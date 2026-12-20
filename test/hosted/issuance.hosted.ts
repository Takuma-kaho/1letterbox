import { beforeAll, it, expect } from "vitest";
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { exampleLimits, setup, account, api } from "./fixtures";
import { SCREEN_API } from "../../src/shared/screen-api";
import { directory, recipientOwner } from "../../src/store/directory";
import { claimRecipient, unused } from "../../src/store/address-routes";
import { storeName } from "../../src/store/data-store";
beforeAll(async () => {
  await setup();
});
it("publishes one address per request, counts paused addresses, and retires deleted routes", async () => {
  const a = await account("issuer");
  const store = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  const issue = (i: number) =>
    store.execute({
      channel: "mcp",
      operation: "create_address",
      input: { request_key: "address-" + i },
      credential: { method: "key", key: a.key },
    });
  const first = await issue(0);
  const { address, address_id } = z
    .object({
      result: z.object({
        data: z.object({ address: z.string(), address_id: z.string() }),
      }),
    })
    .parse(first).result.data;
  expect(await recipientOwner(env, address)).toBe(a.id);
  expect(await issue(0)).toEqual(first);
  expect(
    await (
      await api(a.token, "pause_address", {
        address_id,
        request_key: "pause-01",
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  for (let i = 1; i < 4; i++)
    expect(await issue(i)).toMatchObject({ result: { status: "ok" } });
  const last = await Promise.all([issue(4), issue(5)]);
  expect(
    last
      .map(
        (r) =>
          z.object({ result: z.object({ status: z.string() }) }).parse(r).result
            .status,
      )
      .sort(),
  ).toEqual(["address_limit", "ok"]);
  const d1 = directory(env).db;
  await d1.exec(
    "CREATE TRIGGER outage BEFORE DELETE ON address_routes BEGIN SELECT RAISE(ABORT,'outage'); END",
  );
  try {
    expect(await issue(7)).toMatchObject({
      result: { status: "address_limit" },
    });
  } finally {
    await d1.exec("DROP TRIGGER outage");
  }
  expect(await runDurableObjectAlarm(store)).toBe(true);
  expect(
    await (
      await api(a.token, "delete_address", {
        address_id,
        request_key: "delete-1",
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  expect(await recipientOwner(env, address)).toBeNull();
  expect(await unused(env, address)).toBe(false);
  const db = directory(env).db;
  const reservations = () =>
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM address_routes WHERE user_id=? AND status='reserved'",
      )
      .bind(a.id)
      .first<number>("n");
  expect(await reservations()).toBe(1);
  await db.exec(
    "CREATE TRIGGER stop_release BEFORE DELETE ON address_routes BEGIN SELECT RAISE(ABORT,'outage'); END",
  );
  try {
    // Replaying an earlier request reserves an unused candidate too.
    expect(await issue(1)).toMatchObject({ result: { status: "ok" } });
    expect(await issue(2)).toMatchObject({ result: { status: "ok" } });
    expect(await reservations()).toBe(3);
  } finally {
    await db.exec("DROP TRIGGER stop_release");
  }
  expect(await runDurableObjectAlarm(store)).toBe(true);
  expect(await reservations()).toBe(1);
  expect(await unused(env, address)).toBe(false);
  const other = await account("second");
  expect(await claimRecipient(env, other.id, address)).toBe(false);
  const shared = "new-candidate@agent.example.com";
  const claims = await Promise.all([
    claimRecipient(env, a.id, shared),
    claimRecipient(env, other.id, shared),
  ]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  expect(await recipientOwner(env, shared)).toBeNull();
  expect(await issue(0)).toMatchObject({ result: { status: "not_found" } });
  expect(await issue(6)).toMatchObject({ result: { status: "ok" } });
});

it("allows sharing without an extra slot, but checks the destination on transfer", async () => {
  const a = await account("Owner");
  const store = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  const { data } = z
    .object({ data: SCREEN_API.register_agent.output })
    .parse(
      await (await api(a.token, "register_agent", { name: "Reader" })).json(),
    );
  await directory(env)
    .db.prepare("UPDATE accounts SET limits_json=? WHERE user_id=?")
    .bind(JSON.stringify({ ...exampleLimits, addresses_per_agent: 1 }), a.id)
    .run();
  const issue = async (key: string) => {
    const outcome = await store.execute({
      channel: "mcp",
      operation: "create_address",
      input: { request_key: "new-slot" },
      credential: { method: "key", key },
    });
    return z
      .object({
        result: z.object({ data: z.object({ address_id: z.string() }) }),
      })
      .parse(outcome).result.data.address_id;
  };
  const address_id = await issue(a.key);
  await issue(data.key);
  const input = { address_id, to_agent_id: data.agent_id };
  expect(
    await (await api(a.token, "share_agent_address", input)).json(),
  ).toMatchObject({ status: "ok" });
  expect(
    await (await api(a.token, "transfer_agent_address", input)).json(),
  ).toMatchObject({ status: "address_limit" });
});

it("retries publication separately without releasing a locally issued address", async () => {
  const a = await account("Retry");
  const store = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  const issue = () =>
    store.execute({
      channel: "mcp",
      operation: "create_address",
      input: { request_key: "transaction" },
      credential: { method: "key", key: a.key },
    });
  const db = directory(env).db;
  await db.exec(
    "CREATE TRIGGER stop_publish BEFORE UPDATE ON address_routes BEGIN SELECT RAISE(ABORT,'outage'); END",
  );
  try {
    expect(await issue()).toEqual({ kind: "failed" });
  } finally {
    await db.exec("DROP TRIGGER stop_publish");
  }
  const state = () =>
    db
      .prepare("SELECT status FROM address_routes WHERE user_id=?")
      .bind(a.id)
      .first<string>("status");
  expect(await state()).toBe("reserved");
  expect(await runDurableObjectAlarm(store)).toBe(true);
  expect(await state()).toBe("active");
  const outcome = await issue();
  const { address } = z
    .object({ result: z.object({ data: z.object({ address: z.string() }) }) })
    .parse(outcome).result.data;
  expect(await recipientOwner(env, address)).toBe(a.id);
});

it("issues from the dashboard only for an active agent of the current account and shares the plan limit", async () => {
  const a = await account("dashboard-owner");
  const other = await account("dashboard-other");
  const issue = async (agent_id: string) =>
    (
      await api(a.token, "create_agent_address", {
        agent_id,
        service: "Notion",
      })
    ).json();
  expect(await issue(other.agent.id)).toMatchObject({ status: "not_found" });
  const { address, address_id } = z
    .object({ data: SCREEN_API.create_agent_address.output })
    .parse(await issue(a.agent.id)).data;
  expect(await recipientOwner(env, address)).toBe(a.id);
  expect(
    await (
      await api(a.token, "list_addresses", { agent_id: a.agent.id })
    ).json(),
  ).toMatchObject({
    data: {
      addresses: [
        {
          address_id,
          owner_agent_id: a.agent.id,
          services: [{ name: "Notion" }],
        },
      ],
    },
  });
  await directory(env)
    .db.prepare("UPDATE accounts SET limits_json=? WHERE user_id=?")
    .bind(JSON.stringify({ ...exampleLimits, addresses: 1 }), a.id)
    .run();
  expect(await issue(a.agent.id)).toMatchObject({ status: "address_limit" });
  await api(a.token, "pause_agent", { agent_id: a.agent.id });
  expect(await issue(a.agent.id)).toMatchObject({ status: "not_found" });
});
