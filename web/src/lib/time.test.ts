import { describe, expect, it } from "vitest";
import { formatDateTime } from "./time";

describe("formatDateTime", () => {
  it("shows a UTC time in the given time zone", () => {
    expect(formatDateTime("2026-12-05T12:40:00Z", "Asia/Tokyo")).toBe(
      "2026-12-05 21:40",
    );
    expect(formatDateTime("2026-12-05T12:40:00Z", "America/New_York")).toBe(
      "2026-12-05 07:40",
    );
    expect(formatDateTime("2026-12-05T12:40:00Z", "UTC")).toBe(
      "2026-12-05 12:40",
    );
  });

  it("moves the date when the local time crosses midnight", () => {
    expect(formatDateTime("2026-12-31T20:05:00Z", "Asia/Tokyo")).toBe(
      "2027-01-01 05:05",
    );
  });

  it("shows midnight as 00, not 24", () => {
    expect(formatDateTime("2026-12-05T15:00:00Z", "Asia/Tokyo")).toBe(
      "2026-12-06 00:00",
    );
  });
});
