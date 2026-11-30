import { afterEach, describe, expect, it, vi } from "vitest";
import { errorNameOf, logEvent } from "./logger";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logEvent", () => {
  it("writes one JSON line with the event and its fields", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    logEvent("operation_finished", {
      operation: "suspend_self",
      status: "ok",
      elapsed_ms: 3,
    });
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        event: "operation_finished",
        operation: "suspend_self",
        status: "ok",
        elapsed_ms: 3,
      }),
    );
  });
});

describe("errorNameOf", () => {
  it("returns only the kind of an error, not its message", () => {
    expect(errorNameOf(new TypeError("body: secret mail text"))).toBe(
      "TypeError",
    );
    expect(errorNameOf(new Error("code 123456"))).toBe("Error");
    expect(errorNameOf("a thrown string")).toBe("other");
  });
});
