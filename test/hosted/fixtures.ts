import withdrawals from "../../migrations/hosted/0006_withdrawals.sql?raw";
import erasure from "../../migrations/hosted/0005_erasure.sql?raw";
import type { MailId } from "../../src/shared/ids";
import { findMail, listAttachmentsByMail } from "../../src/store/mails";
import { sealMail } from "../../src/store/mail-content";
import { mailKeys } from "../../src/store/mail-keys";
// Provision synthetic accounts without adding a registration endpoint.
import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import registration from "../../migrations/hosted/0004_registration.sql?raw";
import limits from "../../migrations/hosted/0003_limits.sql?raw";
import recipients from "../../migrations/hosted/0002_recipients.sql?raw";
import schema from "../../migrations/hosted/0001_directory.sql?raw";
import { newId, randomPart, SessionId, UserId } from "../../src/shared/ids";
import { sha256Hex } from "../../src/shared/crypto";
import { openDb, type Db } from "../../src/store/db";
import {
  directory,
  routeHash,
  type RouteKind,
} from "../../src/store/directory";
import { registerAccessRoute } from "../../src/store/access-routes";
import { provisionKey } from "../../src/store/personal-key";
import { filesFor } from "../../src/store/personal-files";
import { openPersonalStore, storeName } from "../../src/store/data-store";
import { insertUser } from "../../src/store/users";
import { insertSession } from "../../src/store/sessions";
import { insertAgent } from "../../src/store/agents";
import { insertCredential } from "../../src/store/agent-credentials";
import {
  agentRow,
  keyCredentialRow,
  oauthCredentialRow,
  userRow,
} from "../helpers/rows";
import { ORIGIN } from "../helpers/app";

export function setup() {
  return directory(env).db.exec(
    [schema, recipients, limits, registration, erasure, withdrawals]
      .join("\n")
      .replace(/^--.*$/gm, "")
      .trim(),
  );
}
export function personal<T>(id: UserId, fn: (db: Db, kv: SyncKvStorage) => T) {
  return runInDurableObject(
    env.DATA_STORE.getByName(storeName({ edition: "hosted", user_id: id })),
    (_instance, state) => fn(openDb(state.storage), state.storage.kv),
  );
}
export async function route(
  id: UserId,
  kind: RouteKind,
  token: string,
  expiry: number | null = null,
) {
  await directory(env)
    .db.prepare("INSERT INTO access_routes VALUES (?,?,?,?)")
    .bind(kind, await routeHash(env, kind, token), id, expiry)
    .run();
}
export const exampleLimits = {
  version: 1,
  effective_at: 1,
  plan: "free",
  agents: 2,
  addresses: 5,
  addresses_per_agent: 50,
  monthly_dedicated_sends: 100,
  personal_connections: 1,
  retention_days: 30,
  storage_bytes: null,
};
export async function account(name: string) {
  const id = newId(UserId),
    token = randomPart(32),
    key = randomPart(40);
  const session = newId(SessionId);
  const tokenHash = await sha256Hex(token);
  const agent = agentRow({ name });
  const credential = keyCredentialRow(agent.id, await sha256Hex(key));
  const oauth = oauthCredentialRow(agent.id, "shared-client");
  await runInDurableObject(
    env.DATA_STORE.getByName(storeName({ edition: "hosted", user_id: id })),
    (_instance, state) => provisionKey(state.storage.kv, env, id),
  );
  await personal(id, (db) => {
    insertUser(db, { ...userRow(), id });
    insertSession(db, {
      id: session,
      token_hash: tokenHash,
      device_name: name,
      last_used_at: 1,
      expires_at: 4102444800000,
    });
    insertAgent(db, agent);
    insertCredential(db, credential);
    insertCredential(db, oauth);
  });
  await directory(env)
    .db.prepare(
      "INSERT INTO accounts(user_id,status,limits_json) VALUES (?, 'active', ?)",
    )
    .bind(id, JSON.stringify(exampleLimits))
    .run();
  await personal(id, async (db, kv) => {
    await registerAccessRoute(
      env,
      { db, kv },
      id,
      { kind: "session", target: session },
      token,
    );
    await registerAccessRoute(
      env,
      { db, kv },
      id,
      { kind: "key", target: credential.id },
      key,
    );
    await registerAccessRoute(
      env,
      { db, kv },
      id,
      { kind: "oauth", target: oauth.id },
      oauth.id,
    );
  });
  return { id, session, token, key, agent, credential, oauth };
}
export function api(
  token: string,
  operation = "list_sessions",
  input: unknown = {},
) {
  return exports.default.fetch(ORIGIN + "/api/ops/" + operation, {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: "__Host-session=" + token },
    body: JSON.stringify(input),
  });
}

export async function putMailFile(
  owner: UserId,
  path: string,
  content: string,
) {
  const scoped = await openPersonalStore(env, owner);
  if (!scoped) throw new Error("Missing fixture owner");
  await filesFor(scoped).put(path, new TextEncoder().encode(content).buffer);
}
export async function sealFixture(owner: UserId, id: MailId) {
  await personal(owner, async (db, kv) => {
    const mail = findMail(db, id);
    if (!mail) throw new Error("Missing fixture");
    const save = await sealMail(
      await mailKeys(kv, env, owner),
      id,
      mail.address_id,
      { from_address: mail.from_address, subject: mail.subject },
      {
        agent_text: mail.agent_text,
        message_id: mail.message_id,
        in_reply_to: mail.in_reply_to,
        references: mail.references,
      },
      listAttachmentsByMail(db, id),
    );
    db.transaction(() => {
      db.run(
        "UPDATE mails SET agent_text='',from_address='',subject='' WHERE id=?",
        id,
      );
      db.run("UPDATE attachments SET name='',type='' WHERE mail_id=?", id);
      save(db);
    });
  });
}
