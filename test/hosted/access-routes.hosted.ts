// Exercise publication across a real personal store and the local D1 directory.
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { systemClock } from "../../src/shared/clock";
import { sha256Hex } from "../../src/shared/crypto";
import {
  AttachmentId,
  newId,
  randomPart,
  SessionId,
} from "../../src/shared/ids";
import { registerAccessRoute } from "../../src/store/access-routes";
import { insertCredential } from "../../src/store/agent-credentials";
import { directory, routeHash } from "../../src/store/directory";
import { insertSession } from "../../src/store/sessions";
import { keyCredentialRow } from "../helpers/rows";
import { mcpRequest } from "../helpers/app";
import { account, api, personal, route, setup } from "./fixtures";

beforeAll(async () => {
  await setup();
});

it("SEC26 resumes only the same issuance after a failed write or lost acknowledgement", async () => {
  const a = await account("first"),
    b = await account("second");
  const key = randomPart(40);
  const credential = keyCredentialRow(a.agent.id, await sha256Hex(key));
  await personal(a.id, (db) => insertCredential(db, credential));
  const publish = (owner = a.id, target = credential.id) =>
    personal(a.id, (db, kv) =>
      registerAccessRoute(env, { db, kv }, owner, { kind: "key", target }, key),
    );
  const db = directory(env).db;
  await db.exec(
    "CREATE TRIGGER offline BEFORE INSERT ON access_routes BEGIN SELECT RAISE(ABORT, 'offline'); END;",
  );
  await expect(publish()).rejects.toThrow("offline");
  await db.exec("DROP TRIGGER offline");
  expect((await mcpRequest("tools/list", {}, key)).status).toBe(401);
  await expect(publish(b.id)).rejects.toThrow("Duplicate local route");
  await expect(publish(a.id, a.credential.id)).rejects.toThrow(
    "Duplicate local route",
  );

  await Promise.all([publish(), publish()]);
  // Replaying after a successful write has the same state as losing its reply.
  await publish();
  expect((await mcpRequest("tools/list", {}, key)).status).toBe(200);
  const rows = await db
    .prepare(
      "SELECT user_id,expires_at FROM access_routes WHERE kind='key' AND lookup=?",
    )
    .bind(await routeHash(env, "key", key))
    .all();
  expect(rows.results).toEqual([{ user_id: a.id, expires_at: null }]);
  await api(a.token, "revoke_agent", { agent_id: a.agent.id });
  await expect(publish()).rejects.toThrow("Missing local issuance");
  expect((await mcpRequest("tools/list", {}, key)).status).toBe(401);
});

it("SEC26 never claims a conflicting directory entry or changes a login owner", async () => {
  const a = await account("first"),
    b = await account("second");
  const target = newId(SessionId);
  const hash = await sha256Hex(a.token);
  await personal(b.id, (db) =>
    insertSession(db, {
      id: target,
      token_hash: hash,
      device_name: "collision",
      last_used_at: 1,
      expires_at: 4102444800000,
    }),
  );
  const claim = () =>
    personal(b.id, (db, kv) =>
      registerAccessRoute(
        env,
        { db, kv },
        b.id,
        { kind: "session", target },
        a.token,
      ),
    );
  await expect(claim()).rejects.toThrow("Duplicate directory route");
  await expect(claim()).rejects.toThrow("Duplicate directory route");
  expect(await (await api(a.token)).json()).toMatchObject({
    data: { sessions: [{ session_id: a.session, current: true }] },
  });
  await personal(a.id, (db, kv) =>
    registerAccessRoute(
      env,
      { db, kv },
      a.id,
      { kind: "session", target: a.session },
      a.token,
    ),
  );
});

it("SEC26 keeps a link bound to its grant and original fixed expiry", async () => {
  const a = await account("first");
  const handle = randomPart(40),
    expires = systemClock.now() + 60000;
  const grant = "grant:" + handle;
  const record = {
    credential: a.credential.id,
    agent: a.agent.id,
    attachment: newId(AttachmentId),
    expires,
  };
  await personal(a.id, (_, kv) => kv.put(grant, record));
  const publish = (value = handle, deadline = expires) =>
    personal(a.id, (db, kv) =>
      registerAccessRoute(
        env,
        { db, kv },
        a.id,
        { kind: "link", target: a.credential.id, handle: value },
        handle,
        deadline,
      ),
    );
  await publish();
  await publish();
  await expect(publish(randomPart(40))).rejects.toThrow(
    "Duplicate local route",
  );
  await expect(publish(handle, expires + 1)).rejects.toThrow(
    "Duplicate local route",
  );
  const db = directory(env).db;
  const lookup = await routeHash(env, "link", handle);
  await db
    .prepare("DELETE FROM access_routes WHERE lookup=?")
    .bind(lookup)
    .run();
  await route(a.id, "link", handle, expires + 1);
  await expect(publish()).rejects.toThrow("Conflicting directory route");
  expect(
    await db
      .prepare("SELECT expires_at FROM access_routes WHERE lookup=?")
      .bind(lookup)
      .first("expires_at"),
  ).toBe(expires + 1);
  await personal(a.id, (_, kv) => kv.delete(grant));
  await expect(publish()).rejects.toThrow("Missing local issuance");
  await personal(a.id, (db, kv) => {
    kv.put(grant, record);
    db.run("DELETE FROM agent_credentials WHERE id=?", a.credential.id);
  });
  await expect(publish()).rejects.toThrow("Missing local issuance");
});

it("SEC26 refuses a stale OAuth retry after ownership changes or revocation", async () => {
  const a = await account("first"),
    b = await account("second");
  const retry = () =>
    personal(a.id, (db, kv) =>
      registerAccessRoute(
        env,
        { db, kv },
        a.id,
        { kind: "oauth", target: a.oauth.id },
        a.oauth.id,
      ),
    );
  await retry();
  const db = directory(env).db;
  const lookup = await routeHash(env, "oauth", a.oauth.id);
  const owner = () =>
    db
      .prepare(
        "SELECT user_id FROM access_routes WHERE kind='oauth' AND lookup=?",
      )
      .bind(lookup)
      .first("user_id");
  await db
    .prepare(
      "UPDATE access_routes SET user_id=? WHERE kind='oauth' AND lookup=?",
    )
    .bind(b.id, lookup)
    .run();
  await expect(retry()).rejects.toThrow("Conflicting directory route");
  expect(await owner()).toBe(b.id);
  await api(a.token, "revoke_agent", { agent_id: a.agent.id });
  await expect(retry()).rejects.toThrow("Missing local issuance");
  expect(await owner()).toBe(b.id);
});
