// Operation limits are server-owned, time-bound and local to the account.
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { directory } from "../../src/store/directory";
import { accountLimits } from "../../src/store/limits";
import type { UserId } from "../../src/shared/ids";
import { callTool } from "../helpers/app";
import { account, api, exampleLimits, setup } from "./fixtures";

beforeAll(async () => {
  await setup();
});
function update(id: UserId, raw: string | null) {
  return directory(env)
    .db.prepare("UPDATE accounts SET limits_json=? WHERE user_id=?")
    .bind(raw, id)
    .run();
}
it("T21 reads both address ceilings for the right account at the effective time", async () => {
  const a = await account("first"),
    b = await account("second");
  const paid = {
    ...exampleLimits,
    plan: "paid",
    effective_at: 50,
    agents: null,
    addresses: null,
  };
  await update(a.id, JSON.stringify(paid));
  const read = (id: UserId, now: number) =>
    accountLimits(env, { edition: "hosted", user_id: id }, now);
  expect(await read(a.id, 49)).toBeNull();
  expect(await read(a.id, 50)).toEqual({ edition: "hosted", limits: paid });
  expect(await read(b.id, 50)).toEqual({
    edition: "hosted",
    limits: exampleLimits,
  });
  await update(a.id, JSON.stringify(exampleLimits));
  expect(await read(a.id, 51)).toEqual(await read(b.id, 51));
});
it("SEC15 refuses missing, malformed or future grants on Web, export and MCP", async () => {
  const a = await account("first"),
    b = await account("second");
  for (const raw of [
    null,
    "{",
    "{}",
    ...[
      { addresses: -1 },
      { version: 2 },
      { plan: "other" },
      { extra: true },
      { effective_at: Number.MAX_SAFE_INTEGER },
    ].map((patch) => JSON.stringify({ ...exampleLimits, ...patch })),
  ]) {
    await update(a.id, raw);
    expect((await api(a.token)).status).toBe(500);
  }
  expect((await api(a.token, "export_data")).status).toBe(500);
  expect(await callTool(a.key, "get_my_permissions")).toHaveProperty("error");
  expect((await api(b.token)).status).toBe(200);
  await update(a.id, JSON.stringify(exampleLimits));
  expect(await callTool(a.key, "get_my_permissions")).toHaveProperty(
    "result.structuredContent.status",
    "ok",
  );
});
it("rejects a self-hosted context on hosted bindings", async () => {
  expect(await accountLimits(env, { edition: "self-hosted" }, 0)).toBeNull();
});
