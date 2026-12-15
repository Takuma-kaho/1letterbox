import { beforeAll, it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { setup, account, api } from "./fixtures";
import { agentRoute, sessionRoute } from "../../src/ops/auth/route";
import { getDataStore } from "../../src/store/data-store";
import { SCREEN_API } from "../../src/shared/screen-api";
import { z } from "zod";
beforeAll(async () => {
  await setup();
});
it("enforces a shared connection ceiling while allowing OAuth reconnection", async () => {
  const a = await account("Team");
  const { data } = z
    .object({ data: SCREEN_API.register_agent.output })
    .parse(
      await (await api(a.token, "register_agent", { name: "Second" })).json(),
    );
  const scoped = await agentRoute(env, { method: "key", key: data.key });
  if (!scoped) throw Error("Missing key");
  const store = getDataStore(scoped);
  expect(await store.belongsTo(a.id)).toBe(true);
  expect(
    await (await api(a.token, "register_agent", { name: "Third" })).json(),
  ).toMatchObject({ status: "not_available" });
  const connection = {
    app: { app_name: "Example", app_key: "host:example.org" },
    consent_hash: "new",
    session_token: a.token,
  };
  expect(
    await store.connectAgent({
      ...connection,
      agent: { kind: "new", name: "Third" },
    }),
  ).toEqual({ kind: "invalid" });
  const reconnect = await store.connectAgent({
    ...connection,
    consent_hash: "retry",
    agent: { kind: "existing", agent_id: a.agent.id },
  });
  if (reconnect.kind !== "ok") throw Error("Reconnect failed");
  expect(
    await agentRoute(env, {
      method: "oauth",
      credential_id: reconnect.credential_id,
    }),
  ).toBeTruthy();
  await api(a.token, "revoke_agent", { agent_id: data.agent_id });
  expect(await agentRoute(env, { method: "key", key: data.key })).toBeNull();
  expect(await sessionRoute(env, a.token)).toBeTruthy();
  expect(
    (
      await store.connectAgent({
        ...connection,
        agent: { kind: "new", name: "Third" },
      })
    ).kind,
  ).toBe("ok");
});
