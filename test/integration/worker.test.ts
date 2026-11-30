import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("worker", () => {
  it("returns 404 for a path it does not serve", async () => {
    const response = await exports.default.fetch("https://example.com/unknown");
    expect(response.status).toBe(404);
  });
});
