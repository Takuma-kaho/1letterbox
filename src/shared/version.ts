// Current app version, upstream release repository, and stable SemVer helpers
// for daily update checks (I07).
// See docs/04_design/01_external/08_setup_operation.md「4-1. セルフホスト版」

/** Installed 1LetterBox version. Keep aligned with package.json. */
export const APP_VERSION = "1.0.0";

/** Public GitHub repository checked once a day for new stable releases. */
export const UPSTREAM_REPO = "Takuma-kaho/1letterbox";

const STABLE_SEMVER = /^[vV]?(\d+)\.(\d+)\.(\d+)$/;

/** Parse a stable `MAJOR.MINOR.PATCH` version (with optional leading `v`). */
export function parseStableVersion(
  raw: string,
): readonly [number, number, number] | null {
  const match = STABLE_SEMVER.exec(raw.trim());
  if (match === null) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  return [major, minor, patch];
}

/** Normalize a stable version tag (e.g. `v1.2.0`) to `1.2.0`, or null if invalid. */
export function normalizeVersion(raw: string): string | null {
  const parts = parseStableVersion(raw);
  return parts === null ? null : `${parts[0]}.${parts[1]}.${parts[2]}`;
}

/** True when `candidate` is strictly newer than `current` (both stable SemVer). */
export function isNewerVersion(candidate: string, current: string): boolean {
  const next = parseStableVersion(candidate);
  const cur = parseStableVersion(current);
  if (next === null || cur === null) return false;
  if (next[0] !== cur[0]) return next[0] > cur[0];
  if (next[1] !== cur[1]) return next[1] > cur[1];
  return next[2] > cur[2];
}
