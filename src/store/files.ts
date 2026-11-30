// The file store (R2): raw mails and attachments. Keys start with the user
// ID, then the mail ID.
// See docs/04_design/01_external/05_file_spec.md「7. FL5 保存したメールと添付ファイル」
import type { MailId, UserId } from "../shared/ids";

/** Where the raw mail of a received mail is kept. */
export function rawMailKey(userId: UserId, mailId: MailId): string {
  return `${userId}/${mailId}/raw`;
}

export async function putFile(
  bucket: R2Bucket,
  key: string,
  body: ArrayBuffer,
): Promise<void> {
  await bucket.put(key, body);
}
