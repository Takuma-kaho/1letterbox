// Showing times on screens. Times come from the API in UTC (ISO 8601) and are
// shown in the browser's local time.
// See docs/04_design/02_internal/00_internal_design.md

const PARTS = ["year", "month", "day", "hour", "minute"] as const;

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
