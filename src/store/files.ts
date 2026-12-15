// The file store (R2): raw mails and attachments, received and to send. Keys
// start with the user ID, so all of a user's files share one prefix.
// See docs/04_design/01_external/05_file_spec.md「7. FL5 保存したメールと添付ファイル」
import type { FileStore } from "./personal-files";
import type {
  AgentId,
  MailId,
  OutgoingAttachmentId,
  OutgoingMailId,
  UserId,
} from "../shared/ids";

/** Where the raw mail of a received mail is kept. */
export function rawMailKey(userId: UserId, mailId: MailId): string {
  return `${userId}/${mailId}/raw`;
}

/** Where an attachment of a mail to send is kept. */
export function outgoingAttachmentKey(
  userId: UserId,
  outgoingMailId: OutgoingMailId,
  attachmentId: OutgoingAttachmentId,
): string {
  return `${userId}/out/${outgoingMailId}/${attachmentId}`;
}

/** Where a custom uploaded agent avatar image is kept. */
export function avatarFileKey(userId: UserId, agentId: AgentId): string {
  return `${userId}/avatars/${agentId}`;
}

/** Where the user's own uploaded icon image is kept. */
export function profileAvatarFileKey(userId: UserId): string {
  return `${userId}/avatars/profile`;
}

export async function putFile(
  bucket: FileStore,
  key: string,
  body: ArrayBuffer,
): Promise<void> {
  await bucket.put(key, body);
}

/** The bytes of a stored file, or null if it is not there. */
export async function getFile(
  bucket: FileStore,
  key: string,
): Promise<Uint8Array | null> {
  const object = await bucket.get(key);
  return object === null ? null : new Uint8Array(await object.arrayBuffer());
}

/** The first bytes of a stored file, or null if it is not there. */
export async function getFileHead(
  bucket: FileStore,
  key: string,
  length: number,
): Promise<Uint8Array | null> {
  const object = await bucket.get(key, { range: { offset: 0, length } });
  return object === null ? null : new Uint8Array(await object.arrayBuffer());
}

/** R2 deletes at most this many keys in one call. */
const DELETE_BATCH = 1000;

/** Delete stored files. Keys that are not there are skipped. */
export async function deleteFiles(
  bucket: Pick<R2Bucket, "delete">,
  keys: readonly string[],
): Promise<void> {
  for (let i = 0; i < keys.length; i += DELETE_BATCH) {
    await bucket.delete(keys.slice(i, i + DELETE_BATCH));
  }
}
