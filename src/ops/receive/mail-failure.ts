// A received mail that a pipeline stage could not process after its retries.
// A log row (no content, only the mail's ID) lets
// Home warn with W10 and the history show it.
// See docs/04_design/02_internal/03_processing_logic.md「3-6. 失敗したとき」
import type { Clock } from "../../shared/clock";
import { AuditLogId, newId, type MailId } from "../../shared/ids";
import { insertAuditLog } from "../../store/audit-logs";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";

export function recordMailFailure(
  deps: { db: Db; clock: Clock },
  mailId: MailId,
  result: "raw_kept" | "cleanup_pending" = "raw_kept",
): void {
  deps.db.transaction(() =>
    insertAuditLog(deps.db, {
      id: newId(AuditLogId),
      at: deps.clock.now(),
      actor: "system",
      agent_id: null,
      action: "mail_failed",
      operation: null,
      result,
      target_id: mailId,
    }),
  );
}

/** From the queue: record in the data store that a stage gave up on the mail. */
export async function reportMailFailure(
  env: Env,
  mailId: MailId,
): Promise<void> {
  await getDataStore(env).recordMailFailure(mailId);
}
