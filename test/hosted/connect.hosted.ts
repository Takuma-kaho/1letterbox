import { beforeAll, it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { directory } from "../../src/store/directory";
import { reconnectChoices } from "../../src/ops/agents/connect-agent";
import { consentPage } from "../../src/entry/auth/pages";
import {
  findCredentialByConsentHash,
  findOauthCredential,
} from "../../src/store/agent-credentials";
import { setup, account, api, personal } from "./fixtures";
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
  ).toEqual({ kind: "limit" });
  const choices = await reconnectChoices(scoped, connection.app.app_key);
  expect(choices.limit).toBe(2);
  const page = consentPage("ja", {
    ...choices,
    client_name: "Example",
    redirect_host: "example.org",
    redirect_is_loopback: false,
    handle: "test",
    action: "/oauth/authorize",
    app_name: "Example",
    name: { value: "", taken: false },
  });
  expect(page).toContain("2体まで");
  expect(page).not.toContain('name="agent" value="new"');
  expect(page).toContain(a.agent.id);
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

it("rolls back only unpublished OAuth changes and preserves exact retries", async () => {
  const a = await account("First");
  const scoped = await sessionRoute(env, a.token);
  if (!scoped) throw Error("Missing session");
  const store = getDataStore(scoped);
  const input = {
    session_token: a.token,
    app: { app_name: "Client", app_key: "example.org" },
    consent_hash: "slot",
    agent: { kind: "new", name: "Second" },
  } as const;
  const d1 = directory(env).db;
  async function failPublish(run: () => Promise<void>) {
    await d1.exec(
      "CREATE TRIGGER reject_oauth BEFORE INSERT ON access_routes WHEN NEW.kind='oauth' BEGIN SELECT RAISE(ABORT,'unavailable'); END",
    );
    try {
      await run();
    } finally {
      await d1.exec("DROP TRIGGER reject_oauth");
    }
  }
  await failPublish(async () => {
    expect(await store.connectAgent(input)).toEqual({ kind: "unavailable" });
    expect(
      await store.connectAgent({
        ...input,
        consent_hash: "existing",
        agent: { kind: "existing", agent_id: a.agent.id },
      }),
    ).toEqual({ kind: "unavailable" });
  });
  await personal(a.id, (db) => {
    expect(findCredentialByConsentHash(db, "slot")).toBeNull();
    expect(findCredentialByConsentHash(db, "existing")).toBeNull();
    expect(findOauthCredential(db, a.oauth.id)).not.toBeNull();
  });
  const [ok, retry] = await Promise.all([
    store.connectAgent(input),
    store.connectAgent(input),
  ]);
  if (ok.kind !== "ok") throw Error("Slot was lost");
  expect(retry).toEqual(ok);
  await failPublish(async () => {
    expect(await store.connectAgent(input)).toEqual({ kind: "unavailable" });
  });
  expect(await store.connectAgent(input)).toEqual(ok);
  expect(
    await agentRoute(env, { method: "oauth", credential_id: ok.credential_id }),
  ).toBeTruthy();
});
