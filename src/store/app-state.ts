// Operational key-value state inside DataStore, currently storing the result
// of the daily upstream release check (I07).
// See docs/04_design/02_internal/01_data_structure.md「3-26. `app_state`」
import { z } from "zod";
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
