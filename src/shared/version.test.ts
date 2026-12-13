import { describe, expect, it } from "vitest";
import {
  isNewerVersion,
  normalizeVersion,
  parseStableVersion,
} from "./version";

describe("version helpers (I07)", () => {
  it("parses and normalizes stable semantic version tags", () => {
    expect(parseStableVersion("1.0.0")).toEqual([1, 0, 0]);
    expect(parseStableVersion("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseStableVersion("V10.20.30")).toEqual([10, 20, 30]);
    expect(normalizeVersion(" v2.1.0 ")).toBe("2.1.0");
    expect(parseStableVersion("v1.2.0-beta.1")).toBeNull();
    expect(parseStableVersion("latest")).toBeNull();
    expect(normalizeVersion("1.2")).toBeNull();
  });

  it("compares candidate versions against the installed version", () => {
    expect(isNewerVersion("1.0.1", "1.0.0")).toBe(true);
    expect(isNewerVersion("v1.1.0", "1.0.9")).toBe(true);
    expect(isNewerVersion("v2.0.0", "1.9.9")).toBe(true);
    expect(isNewerVersion("1.0.0", "1.0.0")).toBe(false);
    expect(isNewerVersion("0.9.9", "1.0.0")).toBe(false);
    expect(isNewerVersion("1.0.0", "1.0.1")).toBe(false);
    expect(isNewerVersion("1.2.0-rc.1", "1.0.0")).toBe(false);
    expect(isNewerVersion("not-a-version", "1.0.0")).toBe(false);
  });
});
