import { env } from "cloudflare:workers";
import { beforeAll, it, expect } from "vitest";
import { pauseExcess, releasePause } from "../../src/store/plan-pauses";
import { storeName } from "../../src/store/data-store";
import { setup, account, api, personal } from "./fixtures";
import { recipientOwner } from "../../src/store/directory";
import { SCREEN_API } from "../../src/shared/screen-api";
import { z } from "zod";
beforeAll(async () => {
  await setup();
});
const parse = z.object({ data: SCREEN_API.connect_mail.output });
it("reserves isolated forwarding routes and enforces a shared connection limit", async () => {
  const a = await account("A"),
    b = await account("B");
  const connect = (token: string, address = "me@example.org") =>
    api(token, "connect_mail", { address }).then((r) => r.json());
  const row = parse.parse(await connect(a.token)).data;
  const { address_id, forward_address } = row;
  expect(await recipientOwner(env, forward_address)).toBe(a.id);
  expect(parse.parse(await connect(a.token)).data).toEqual(row);
  expect(await connect(a.token, "second@example.org")).toMatchObject({
    status: "address_limit",
    message_id: "E12",
  });
  const other = parse.parse(await connect(b.token)).data;
  expect(other.forward_address).not.toBe(forward_address);
  expect(await recipientOwner(env, other.forward_address)).toBe(b.id);
  expect(
    await (await api(a.token, "list_mail_connections")).json(),
  ).toMatchObject({ data: { limit: 1, connections: [{ address_id }] } });
  const change = parse.parse(
    await (
      await api(a.token, "regenerate_forward_address", { address_id })
    ).json(),
  ).data;
  expect(await recipientOwner(env, forward_address)).toBeNull();
  expect(await recipientOwner(env, change.forward_address)).toBe(a.id);
  expect(
    await (
      await api(a.token, "disconnect_mail", {
        address_id,
        request_key: "disconnect-mail-01",
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  expect(await recipientOwner(env, change.forward_address)).toBeNull();
  const next = parse.parse(await connect(a.token, "second@example.org")).data;
  expect(await recipientOwner(env, next.forward_address)).toBe(a.id);
  expect(await connect(a.token)).toMatchObject({ status: "address_limit" });
});
it("blocks a paused connection until its owner explicitly releases it", async () => {
  const a = await account("paused");
  const { address_id, forward_address } = parse.parse(
    await (
      await api(a.token, "connect_mail", { address: "to@example.org" })
    ).json(),
  ).data;
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  await personal(a.id, (db) =>
    pauseExcess(
      db,
      { agents: [a.agent.id], addresses: [], connections: [] },
      1,
    ),
  );
  expect(await stub.decideRecipient(forward_address)).toMatchObject({
    kind: "refuse",
  });
  expect(
    await stub.sendingTarget({ address_id, session_token: a.token }),
  ).toMatchObject({ kind: "not_found" });
  expect(
    await (await api(a.token, "list_mail_connections")).json(),
  ).toMatchObject({ data: { connections: [{ plan_hold: "free" }] } });
  await personal(a.id, (db) => releasePause(db, address_id));
  expect(await stub.decideRecipient(forward_address)).toMatchObject({
    kind: "accept",
  });
});

it("releases only the plan hold on an explicit reconnection within capacity", async () => {
  const a = await account("reconnect");
  const connect = async () =>
    parse.parse(
      await (
        await api(a.token, "connect_mail", { address: "same@example.org" })
      ).json(),
    ).data;
  const first = await connect();
  await personal(a.id, (db) =>
    pauseExcess(
      db,
      { agents: [a.agent.id], addresses: [], connections: [] },
      1,
    ),
  );
  expect(
    await (
      await api(a.token, "disconnect_mail", {
        address_id: first.address_id,
        request_key: "disconnect-then-return",
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  const next = await connect();
  expect(next.address_id).toBe(first.address_id);
  expect(next.forward_address).not.toBe(first.forward_address);
  const store = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  expect(await store.decideRecipient(next.forward_address)).toMatchObject({
    kind: "accept",
  });
});
