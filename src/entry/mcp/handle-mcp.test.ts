import { describe, expect, it } from "vitest";
import { bearerKeyOf, toolResult } from "./handle-mcp";

describe("toolResult", () => {
  it("never lets the data replace the status or next_step", () => {
    const result = toolResult({
      status: "ok",
      data: { status: "fake", next_step: "fake" },
      message_id: "A23",
    });
    expect(result.structuredContent).toEqual({
      status: "ok",
      next_step: "Done. Continue with your task.",
    });
  });

  it("fills the values of the message and marks errors", () => {
    const result = toolResult({
      status: "rate_limited",
      retry_after: 12,
      message_id: "A10",
      message_params: { seconds: 12 },
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        status: "rate_limited",
        retry_after: 12,
        next_step: "Too many calls. Wait 12 seconds before calling again.",
      },
    });
  });

  it("does not mark waiting or rejected results as errors", () => {
    expect(
      toolResult({ status: "rejected", message_id: "A04" }),
    ).not.toHaveProperty("isError");
  });
});

describe("bearerKeyOf", () => {
  it("reads the key from a Bearer header only", () => {
    const withKey = new Request("https://app.example", {
      headers: { Authorization: "Bearer abc123" },
    });
    const basic = new Request("https://app.example", {
      headers: { Authorization: "Basic abc123" },
    });
    expect(bearerKeyOf(withKey)).toEqual({ method: "key", key: "abc123" });
    expect(bearerKeyOf(basic)).toBeNull();
    expect(bearerKeyOf(new Request("https://app.example"))).toBeNull();
  });
});
