// The sessions table: screen logins. Only the hash of the cookie value is kept.
// See docs/04_design/02_internal/01_data_structure.md「3-2. `sessions`」
import { z } from "zod";
import { SessionId } from "../shared/ids";
import type { Db } from "./db";

export const SessionRow = z.object({
  id: SessionId,
  token_hash: z.string(),
  device_name: z.string(),
  last_used_at: z.number().int(),
  expires_at: z.number().int(),
});
export type SessionRow = z.infer<typeof SessionRow>;

export function insertSession(db: Db, row: SessionRow): void {
  db.run(
    "INSERT INTO sessions (id, token_hash, device_name, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    row.id,
    row.token_hash,
    row.device_name,
    row.last_used_at,
    row.expires_at,
  );
}

export function findSessionByTokenHash(
  db: Db,
  tokenHash: string,
): SessionRow | null {
  return db.first(
    SessionRow,
    "SELECT * FROM sessions WHERE token_hash = ?",
    tokenHash,
  );
}

/** Record a use of the session and move its expiry. */
export function touchSession(
  db: Db,
  id: SessionId,
  at: number,
  expiresAt: number,
): void {
  db.run(
    "UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?",
    at,
    expiresAt,
    id,
  );
}

/** Delete a login. Returns whether it was there. */
export function deleteSession(db: Db, id: SessionId): boolean {
  return db.run("DELETE FROM sessions WHERE id = ?", id) > 0;
}

/** Delete logins that ended at `now`. Returns how many were deleted. */
export function deleteEndedSessions(db: Db, now: number): number {
  return db.run("DELETE FROM sessions WHERE expires_at <= ?", now);
}

/** Every login, the most recently used first. */
export function listSessions(db: Db): SessionRow[] {
  return db.all(
    SessionRow,
    "SELECT * FROM sessions ORDER BY last_used_at DESC, id",
  );
}
