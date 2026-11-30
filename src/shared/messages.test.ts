import { describe, expect, it } from "vitest";
import { nextStep } from "./messages";

describe("nextStep", () => {
  it("returns the text of a message without values", () => {
    expect(nextStep("A07")).toBe("Not found. Check what you specified.");
  });

  it("fills in the values in braces", () => {
    expect(nextStep("A08", { field: "request_key" })).toBe(
      "Invalid input. Check `request_key`.",
    );
    expect(nextStep("A10", { seconds: 12 })).toBe(
      "Too many calls. Wait 12 seconds before calling again.",
    );
  });
});
