// SEC10: other sites cannot call the screen API.
// See docs/05_development/00_test_plan.md「6-1. 項目一覧」
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ORIGIN, addSession } from "../helpers/app";

describe("SEC10 cross-site calls to the screen API", () => {
  it("SEC10 refuses a call from another site that carries the user's cookie", async () => {
    const cookie = await addSession();
    for (const origin of ["https://evil.example", "null", null]) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Cookie: `__Host-session=${cookie}`,
      };
      if (origin !== null) headers.Origin = origin;
      const response = await exports.default.fetch(
        `${ORIGIN}/api/ops/list_my_logs`,
        { method: "POST", headers, body: "{}" },
      );
      expect(response.status).toBe(403);
    }
  });
});
