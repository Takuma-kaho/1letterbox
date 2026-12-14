// Cross-directory identity and local authority (SEC15, SEC26).
import { env } from "cloudflare:workers";
import { expect, it, beforeAll } from "vitest";
import { directory, routeHash } from "../../src/store/directory";
import { agentRoute } from "../../src/ops/auth/route";
import { verifyAgentCredential } from "../../src/ops/core/run-operation";
import { mcpRequest } from "../helpers/app";
import { account, api, setup, route } from "./fixtures";

beforeAll(async () => {
  await setup();
});
it("SEC15 isolates Web sessions, MCP keys and OAuth connections", async () => {
  const a = await account("alice"),
    b = await account("bob");
  const [first, second] = await Promise.all([api(a.token), api(b.token)]);
  expect(first.status).toBe(200);
  const body = await first.text();
  expect(body).toContain("alice");
  expect(body).not.toContain("bob");
  expect(await second.text()).toContain("bob");
  expect((await mcpRequest("tools/list", {}, a.key)).status).toBe(200);
  const credential = { method: "oauth", credential_id: a.oauth.id } as const;
  const scoped = await agentRoute(env, credential);
  expect(scoped && (await verifyAgentCredential(scoped, credential))).toBe(
    true,
  );
  expect(
    scoped &&
      (await verifyAgentCredential(scoped, {
        ...credential,
        credential_id: b.oauth.id,
      })),
  ).toBe(false);
  expect(
    await agentRoute(env, { method: "oauth", client_id: "shared-client" }),
  ).toBeNull();
});
it("SEC26 denies stale, expired, unmapped and stopped identities", async () => {
  const a = await account("first"),
    b = await account("second");
  expect((await api("unknown")).status).toBe(401);
  await route(a.id, "session", "expired", 1);
  expect((await api("expired")).status).toBe(401);
  const db = directory(env).db;
  await db
    .prepare("UPDATE access_routes SET user_id=? WHERE lookup=?")
    .bind(b.id, await routeHash(env, "session", a.token))
    .run();
  expect((await api(a.token)).status).toBe(401);
  await db
    .prepare("UPDATE accounts SET status='suspended' WHERE user_id=?")
    .bind(a.id)
    .run();
  expect((await mcpRequest("tools/list", {}, a.key)).status).toBe(401);
  expect((await api(b.token)).status).toBe(200);
});
