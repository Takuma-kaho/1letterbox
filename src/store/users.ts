// The users table: the one user and their settings.
// See docs/04_design/02_internal/01_data_structure.md「3-1. `users`」
import { z } from "zod";
import { UserId } from "../shared/ids";
import type { Db } from "./db";

export const UserRow = z.object({
  id: UserId,
  github_login: z.string(),
  locale: z.string(),
  retention_days: z.number().int().nullable(),
  created_at: z.number().int(),
});
export type UserRow = z.infer<typeof UserRow>;

export function insertUser(db: Db, row: UserRow): void {
  db.run(
    "INSERT INTO users (id, github_login, locale, retention_days, created_at) VALUES (?, ?, ?, ?, ?)",
    row.id,
    row.github_login,
    row.locale,
    row.retention_days,
    row.created_at,
  );
}

/** The user, or null before setup. There is at most one row. */
export function getUser(db: Db): UserRow | null {
  return db.first(UserRow, "SELECT * FROM users LIMIT 1");
}

export function setUserLocale(db: Db, locale: string): void {
  db.run("UPDATE users SET locale = ?", locale);
}

/** Days to keep mail bodies. Null keeps them forever. */
export function setUserRetention(db: Db, days: number | null): void {
  db.run("UPDATE users SET retention_days = ?", days);
}
