// The notification_targets table: where notices go. The secret (a browser's
// address and keys, a webhook URL, a bot token) is kept encrypted.
// See docs/04_design/02_internal/01_data_structure.md「3-3. `notification_targets`」
import { z } from "zod";
import { NOTIFICATION_TARGET_KINDS } from "../shared/codes";
import { NotificationTargetId } from "../shared/ids";
import type { Db } from "./db";

export const NotificationTargetRow = z.object({
  id: NotificationTargetId,
  kind: z.enum(NOTIFICATION_TARGET_KINDS),
  label: z.string(),
  secret: z.instanceof(ArrayBuffer),
  created_at: z.number().int(),
});
export type NotificationTargetRow = z.infer<typeof NotificationTargetRow>;

export function insertNotificationTarget(
  db: Db,
  row: NotificationTargetRow,
): void {
  db.run(
    "INSERT INTO notification_targets (id, kind, label, secret, created_at) VALUES (?, ?, ?, ?, ?)",
    row.id,
    row.kind,
    row.label,
    row.secret,
    row.created_at,
  );
}

/** Every target, the oldest first. */
export function listNotificationTargets(db: Db): NotificationTargetRow[] {
  return db.all(
    NotificationTargetRow,
    "SELECT * FROM notification_targets ORDER BY created_at, rowid",
  );
}

export function findNotificationTarget(
  db: Db,
  id: NotificationTargetId,
): NotificationTargetRow | null {
  return db.first(
    NotificationTargetRow,
    "SELECT * FROM notification_targets WHERE id = ?",
    id,
  );
}

/** Whether the target was there to delete. */
export function deleteNotificationTarget(
  db: Db,
  id: NotificationTargetId,
): boolean {
  return db.run("DELETE FROM notification_targets WHERE id = ?", id) > 0;
}

export function countNotificationTargets(db: Db): number {
  return (
    db.first(
      z.object({ n: z.number() }),
      "SELECT COUNT(*) AS n FROM notification_targets",
    )?.n ?? 0
  );
}
