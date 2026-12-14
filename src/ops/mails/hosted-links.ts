// A hosted URL contains only a signed random grant. Recheck the local
// credential, agent, message and attachment policy at download time.
// See docs/04_design/01_external/06_data_exchange.md「3-10. 受け取った添付ファイルの受け渡し」
import { z } from "zod";
import { signHmacHex, verifyHmacHex } from "../../shared/crypto";
import { FILE_LINK_PREFIX } from "../../shared/file-link";
import {
  AgentId,
  AttachmentId,
  CredentialId,
  randomPart,
  type UserId,
} from "../../shared/ids";
import type { Db } from "../../store/db";
import { getDataStore } from "../../store/data-store";
import { directory, resolveRoute, routeHash } from "../../store/directory";
import { findAgent } from "../../store/agents";
import { findAttachment, findVisibleMail } from "../../store/mails";
import { filesFor } from "../../store/personal-files";
import { attachmentAccess } from "./attachment-access";
import type { AgentActor } from "../core/operation";

const Grant = z.object({
  attachment: AttachmentId,
  credential: CredentialId,
  agent: AgentId,
  expires: z.number().int(),
});

/** A route is never published until its local grant exists. */
export async function issueGrant(
  env: Env,
  kv: SyncKvStorage,
  id: UserId,
  actor: AgentActor,
  attachment: AttachmentId,
  expires: number,
) {
  const handle = randomPart(40);
  const { db, link } = directory(env);
  const lookup = await routeHash(env, "link", handle);
  const signature = await signHmacHex(link, "download:" + handle);
  const grant = Grant.parse({
    attachment,
    credential: actor.credential_id,
    agent: actor.agent_id,
    expires,
  });
  kv.put("grant:" + handle, grant);
  try {
    await db
      .prepare(
        "INSERT INTO access_routes(kind,lookup,user_id,expires_at) VALUES ('link',?,?,?)",
      )
      .bind(lookup, id, expires)
      .run();
  } catch (error) {
    kv.delete("grant:" + handle);
    throw error;
  }
  return FILE_LINK_PREFIX + handle + "." + signature;
}

/** Access must still be valid even if the link has time left. */
export function readGrant(
  db: Db,
  kv: SyncKvStorage,
  handle: string,
  now: number,
) {
  const parsed = Grant.safeParse(kv.get("grant:" + handle));
  if (!parsed.success || parsed.data.expires <= now) return null;
  const { agent, attachment, credential } = parsed.data;
  if (
    !db.first(
      z.object({ id: CredentialId }),
      "SELECT id FROM agent_credentials WHERE id=? AND agent_id=?",
      credential,
      agent,
    ) ||
    findAgent(db, agent)?.status !== "active"
  )
    return null;
  const file = findAttachment(db, attachment);
  if (!file) return null;
  const mail = findVisibleMail(db, agent, file.mail_id);
  if (
    !mail ||
    (mail.delete_at !== null && mail.delete_at <= now) ||
    attachmentAccess({ db, agentId: agent, mail, now }, file).status !==
      "provided"
  )
    return null;
  return { name: file.name, content_key: file.content_key };
}

/** Check the signature before touching the directory or any personal file. */
export async function hostedDownload(env: Env, token: string, now: number) {
  const [handle, signature, ...extra] = token.split(".");
  if (
    !handle ||
    !signature ||
    extra.length ||
    !/^[a-z0-9]{40}$/.test(handle) ||
    !(await verifyHmacHex(directory(env).link, "download:" + handle, signature))
  )
    return null;
  const scoped = await resolveRoute(env, "link", handle, now);
  if (!scoped) return null;
  const grant = await getDataStore(scoped).downloadGrant(handle);
  if (!grant) return null;
  const object = await filesFor(scoped).get(grant.content_key);
  return object ? { name: grant.name, body: object.body } : null;
}
