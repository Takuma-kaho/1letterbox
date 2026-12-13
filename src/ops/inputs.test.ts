import { describe, expect, it } from "vitest";
import { Cursor, Limit, RequestKey, encodeCursor } from "./inputs";

describe("RequestKey", () => {
  it("accepts 8 to 100 characters only", () => {
    expect(RequestKey.safeParse("a".repeat(7)).success).toBe(false);
    expect(RequestKey.safeParse("a".repeat(8)).success).toBe(true);
    expect(RequestKey.safeParse("a".repeat(100)).success).toBe(true);
    expect(RequestKey.safeParse("a".repeat(101)).success).toBe(false);
  });
});

describe("Limit", () => {
  it("defaults to 20 and accepts 1 to 100", () => {
    expect(Limit.parse(undefined)).toBe(20);
    expect(Limit.safeParse(0).success).toBe(false);
    expect(Limit.safeParse(100).success).toBe(true);
    expect(Limit.safeParse(101).success).toBe(false);
  });
});

describe("Cursor", () => {
  it("reads back what encodeCursor made", () => {
    expect(Cursor.parse(encodeCursor(123, "log_abc"))).toEqual({
      at: 123,
      id: "log_abc",
    });
  });

  it("rejects text that is not a cursor", () => {
    expect(Cursor.safeParse("not a cursor").success).toBe(false);
    expect(Cursor.safeParse(btoa(JSON.stringify({ at: "x" }))).success).toBe(
      false,
    );
  });
});
