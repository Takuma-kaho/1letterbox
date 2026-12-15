// Retire a hosted intake separately from cleaning its temporary R2 objects.
// See docs/04_design/02_internal/03_processing_logic.md「3-6. 失敗したとき」
import { MailId, type UserId } from "../../shared/ids";
import { errorNameOf, logEvent } from "../../shared/logger";
import type { Db } from "../../store/db";
import { deleteFiles } from "../../store/files";
import { findMail, listAttachmentsByMail } from "../../store/mails";
import type { FileStore } from "../../store/personal-files";

const PREFIX = "sweep:";
const RETRY_DELAY = 60000;

/** The marker survives completion and a crash or failure during deletion. */
export function queueSweep(kv: SyncKvStorage, id: MailId, now: number) {
  kv.put(PREFIX + id, now);
}

/** Next pending cleanup, independent of whether any stage is still queued. */
export function nextSweep(kv: SyncKvStorage) {
  let next = Infinity;
  for (const [, due] of kv.list<number>({ prefix: PREFIX }))
    next = Math.min(next, due);
  return next;
}

/** Only completed or abandoned store attempts are eligible. Even a terminal
 * failure can follow a successful SQL commit whose response was lost. */
export async function sweepFiles(
  kv: SyncKvStorage,
  db: Db,
  files: Pick<FileStore, "list" | "delete">,
  owner: UserId,
  now: number,
) {
  for (const [key, due] of [...kv.list<number>({ prefix: PREFIX })]) {
    if (due > now) continue;
    const id = MailId.parse(key.slice(PREFIX.length));
    const prefix = owner + "/" + id + "/";
    try {
      const keep = new Set(
        listAttachmentsByMail(db, id).map((a) => a.content_key),
      );
      const mail = findMail(db, id);
      if (mail) keep.add(mail.raw_key);
      let cursor: string | undefined;
      do {
        const page = await files.list({
          prefix,
          ...(cursor ? { cursor } : {}),
        });
        const extra = page.objects
          .map((item) => item.key)
          .filter((path) => path.startsWith(prefix) && !keep.has(path));
        await deleteFiles(files, extra);
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      // A late writer can request another pass while R2 is busy.
      if (kv.get(key) === due) kv.delete(key);
    } catch (error) {
      kv.put(key, now + RETRY_DELAY);
      logEvent("retention_cleanup_failed", { error_name: errorNameOf(error) });
    }
  }
}
