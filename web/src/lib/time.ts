// Showing times on screens. Times come from the API in UTC (ISO 8601) and are
// shown in the browser's local time.
// See docs/04_design/02_internal/00_internal_design.md

const PARTS = ["year", "month", "day", "hour", "minute"] as const;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MONTH_DAYS = 30;

/**
 * Formats an ISO 8601 time as "YYYY-MM-DD HH:mm" in the given time zone,
 * the browser's own when none is given.
 */
export function formatDateTime(iso: string, timeZone?: string): string {
  const format = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  });
  const parts = format.formatToParts(Date.parse(iso));
  const [year, month, day, hour, minute] = PARTS.map(
    (type) => parts.find((p) => p.type === type)?.value ?? "",
  );
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

/**
 * Formats an ISO 8601 past timestamp as a compact relative time (e.g. "2分前",
 * "昨日", "2m ago") and falls back to `formatDateTime` once it is 30+ days old.
 */
export function formatRelativeTime(
  iso: string,
  nowMs: number,
  locale: string,
  justNowLabel: string,
  timeZone?: string,
): string {
  const diffMs = nowMs - Date.parse(iso);
  if (diffMs < MINUTE_MS) return justNowLabel;
  const rtf = new Intl.RelativeTimeFormat(locale, {
    numeric: "auto",
    style: "narrow",
  });
  if (diffMs < HOUR_MS) {
    return rtf.format(-Math.floor(diffMs / MINUTE_MS), "minute");
  }
  if (diffMs < DAY_MS) {
    return rtf.format(-Math.floor(diffMs / HOUR_MS), "hour");
  }
  const days = Math.floor(diffMs / DAY_MS);
  if (days < MONTH_DAYS) {
    return rtf.format(-days, "day");
  }
  return formatDateTime(iso, timeZone);
}
