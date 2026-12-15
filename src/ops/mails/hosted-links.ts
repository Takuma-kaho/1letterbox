// A hosted URL contains only a signed random grant. Recheck the local
// credential, agent, message and attachment policy at download time.
// See docs/04_design/01_external/06_data_exchange.md「3-10. 受け取った添付ファイルの受け渡し」
import { systemClock } from "../../shared/clock";
import { signHmacHex, verifyHmacHex } from "../../shared/crypto";
import { FILE_LINK_PREFIX } from "../../shared/file-link";
import { type AttachmentId, randomPart, type UserId } from "../../shared/ids";
import type { Db } from "../../store/db";
import { getDataStore } from "../../store/data-store";
import {
  Grant,
  activeGrant,
  registerAccessRoute,
  type RouteStore,
} from "../../store/access-routes";
import { directory, resolveRoute } from "../../store/directory";
import { findAttachment, findVisibleMail } from "../../store/mails";
import { filesFor } from "../../store/personal-files";
import { attachmentAccess } from "./attachment-access";
import type { AgentActor } from "../core/operation";

/** A route is never published until its local grant exists. */
export async function issueGrant(
  env: Env,
  store: RouteStore,
  id: UserId,
  actor: AgentActor,
  attachment: AttachmentId,
  expires: number,
) {
  const { kv } = store;
  const handle = randomPart(40);
  const { link } = directory(env);
  const signature = await signHmacHex(link, "download:" + handle);
  const grant = Grant.parse({
    attachment,
    credential: actor.credential_id,
    agent: actor.agent_id,
    expires,
  });
  kv.put("grant:" + handle, grant);
  try {
    await registerAccessRoute(
      env,
      store,
      id,
      { kind: "link", target: grant.credential, handle },
      handle,
      expires,
    );
  } catch (error) {
    kv.delete("grant:" + handle);
    throw error;
  }
  return FILE_LINK_PREFIX + handle + "." + signature;
}

/** Access must still be valid even if the link has time left. */
export async function readGrant(db: Db, kv: SyncKvStorage, handle: string) {
  const grant = activeGrant({ db, kv }, handle, systemClock.now());
  if (!grant) return null;
  const { agent, attachment } = grant;
  await db.mail?.attachment(db, attachment, agent);
  const now = systemClock.now();
  if (!activeGrant({ db, kv }, handle, now)) return null;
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
  const store = getDataStore(scoped);
  const grant = await store.downloadGrant(handle);
  if (!grant) return null;
  const object = await filesFor(scoped).get(grant.content_key);
  if (!object) return null;
  // Policy can change while fetching and authenticating the object.
  const current = await store.downloadGrant(handle);
  return current?.content_key === grant.content_key
    ? { name: current.name, body: object.body }
    : null;
}
