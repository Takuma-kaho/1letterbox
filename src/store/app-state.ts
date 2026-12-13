// Operational key-value state inside DataStore, currently storing the result
// of the daily upstream release check (I07).
// See docs/04_design/02_internal/01_data_structure.md「3-26. `app_state`」
import { z } from "zod";
import { UPDATE_STEPS } from "../shared/codes";
import type { Db } from "./db";

const LATEST_RELEASE_KEY = "latest_release";

const AppStateRow = z.object({
  key: z.string(),
  value: z.string(),
  updated_at: z.number().int(),
});

const StoredReleasePayload = z.object({
  version: z.string().min(1),
  url: z.string().url(),
});

export type StoredLatestRelease = {
  version: string;
  url: string;
  checked_at: number;
};

/** Read the last recorded upstream release, or null if none has been stored. */
export function getLatestRelease(db: Db): StoredLatestRelease | null {
  const row = db.first(
    AppStateRow,
    "SELECT key, value, updated_at FROM app_state WHERE key = ?",
    LATEST_RELEASE_KEY,
  );
  if (row === null) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(row.value);
  } catch {
    return null;
  }
  const payload = StoredReleasePayload.safeParse(parsedJson);
  if (!payload.success) return null;
  return {
    version: payload.data.version,
    url: payload.data.url,
    checked_at: row.updated_at,
  };
}

/** Save the latest upstream release found by the daily check. */
export function saveLatestRelease(
  db: Db,
  release: { version: string; url: string },
  checkedAt: number,
): void {
  db.run(
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    LATEST_RELEASE_KEY,
    JSON.stringify({ version: release.version, url: release.url }),
    checkedAt,
  );
}

const UPDATE_KEY_KEY = "update_key";
const UPDATE_RUN_KEY = "update_run";

/** The GitHub key for one-click updates. The token is kept encrypted. */
export const UpdateKeyState = z.object({
  repo: z.string(),
  /** The token, encrypted with the app's key (base64). */
  sealed: z.string(),
  /** When GitHub stops accepting it; null when it never expires. */
  expires_at: z.number().int().nullable(),
});
export type UpdateKeyState = z.infer<typeof UpdateKeyState>;

/** The update the user started, and how far it got. */
export const UpdateRunState = z.object({
  target_version: z.string(),
  /** Names this start in the workflow run's name, to tell its run from others. */
  request: z.string(),
  started_at: z.number().int(),
  state: z.enum(["running", "failed", "done"]),
  step: z.enum(UPDATE_STEPS),
});
export type UpdateRunState = z.infer<typeof UpdateRunState>;

function readState<T>(db: Db, key: string, schema: z.ZodType<T>): T | null {
  const row = db.first(
    AppStateRow,
    "SELECT key, value, updated_at FROM app_state WHERE key = ?",
    key,
  );
  if (row === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(row.value);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

function writeState(db: Db, key: string, value: unknown, now: number): void {
  db.run(
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    JSON.stringify(value),
    now,
  );
}

export function getUpdateKey(db: Db): UpdateKeyState | null {
  return readState(db, UPDATE_KEY_KEY, UpdateKeyState);
}

export function saveUpdateKey(db: Db, key: UpdateKeyState, now: number): void {
  writeState(db, UPDATE_KEY_KEY, key, now);
}

export function deleteUpdateKey(db: Db): void {
  db.run("DELETE FROM app_state WHERE key = ?", UPDATE_KEY_KEY);
}

export function getUpdateRun(db: Db): UpdateRunState | null {
  return readState(db, UPDATE_RUN_KEY, UpdateRunState);
}

export function saveUpdateRun(db: Db, run: UpdateRunState, now: number): void {
  writeState(db, UPDATE_RUN_KEY, run, now);
}
