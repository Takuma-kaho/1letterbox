import { describe, expect, it } from "vitest";
import { formatDateTime, formatRelativeTime } from "./time";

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

describe("formatRelativeTime", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");

  it("formats sub-minute, minutes, hours, days, and 30+ day dates", () => {
    expect(
      formatRelativeTime("2026-12-07T11:59:30Z", now, "ja", "たった今", "UTC"),
    ).toBe("たった今");
    expect(
      formatRelativeTime("2026-12-07T11:58:00Z", now, "ja", "たった今", "UTC"),
    ).toBe("2分前");
    expect(
      formatRelativeTime("2026-12-07T11:00:00Z", now, "ja", "たった今", "UTC"),
    ).toBe("1時間前");
    expect(
      formatRelativeTime("2026-12-06T12:00:00Z", now, "ja", "たった今", "UTC"),
    ).toBe("昨日");
    expect(
      formatRelativeTime("2026-12-04T12:00:00Z", now, "en", "Just now", "UTC"),
    ).toBe("3d ago");
    expect(
      formatRelativeTime("2026-10-01T08:15:00Z", now, "ja", "たった今", "UTC"),
    ).toBe("2026-10-01 08:15");
  });
});
