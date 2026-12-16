// Hosted expiry is calculated from the original receive or creation time.
// A downgrade never extends an existing earlier deadline.
import { z } from "zod";
import type { Db } from "./db";
import { setUserRetention } from "./users";

const DAY = 86400000;
export function applyRetention(
  db: Db,
  days: number,
  at: number,
  upgrade: boolean,
) {
  db.transaction(() => {
    setUserRetention(db, days);
    for (const [table, column] of [
      ["mails", "received_at"],
      ["outgoing_mails", "created_at"],
    ] as const) {
      const duration = days * DAY;
      if (upgrade) {
        db.run(
          `UPDATE ${table} SET delete_at=${column}+? WHERE delete_at IS NULL OR delete_at>?`,
          duration,
          at,
        );
      } else {
        db.run(
          `UPDATE ${table} SET delete_at=MIN(COALESCE(delete_at,?),CASE WHEN ${column}+?<? THEN ? ELSE ${column}+? END)`,
          Number.MAX_SAFE_INTEGER,
          duration,
          at,
          at + 30 * DAY,
          duration,
        );
      }
    }
  });
}

export function upcomingExpiry(db: Db, now: number, through = now + 7 * DAY) {
  return db.first(
    z.object({ count: z.number(), first: z.number().nullable() }),
    `
 SELECT COUNT(*) count,MIN(delete_at) first FROM (
 SELECT delete_at FROM mails WHERE delete_at>? AND delete_at<=?
 UNION ALL SELECT delete_at FROM outgoing_mails WHERE status<>'waiting' AND delete_at>? AND delete_at<=?)`,
    now,
    through,
    now,
    through,
  );
}
