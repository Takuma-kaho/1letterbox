import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ORIGIN, addSession } from "../helpers/app";

function apiRequest(
  path: string,
  init: {
    method?: string;
    origin?: string | null;
    cookie?: string;
    body?: string;
  },
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (init.origin !== null) headers.Origin = init.origin ?? ORIGIN;
  if (init.cookie !== undefined)
    headers.Cookie = `__Host-session=${init.cookie}`;
  return exports.default.fetch(`${ORIGIN}${path}`, {
    method: init.method ?? "POST",
    headers,
    ...(init.body === undefined ? {} : { body: init.body }),
  });
}

describe("/api/ops", () => {
  it("answers 401 without a login", async () => {
    expect(
      (await apiRequest("/api/ops/list_my_logs", { body: "{}" })).status,
    ).toBe(401);
  });

  it("answers 405 for a method other than POST", async () => {
    expect(
      (await apiRequest("/api/ops/list_my_logs", { method: "GET" })).status,
    ).toBe(405);
  });

  it("answers 400 for a body that is not JSON", async () => {
    const cookie = await addSession();
    expect(
      (await apiRequest("/api/ops/list_my_logs", { cookie, body: "not json" }))
        .status,
    ).toBe(400);
  });

  it("answers 404 for a path outside /api/ops/", async () => {
    expect((await apiRequest("/api/other", { body: "{}" })).status).toBe(404);
  });

  it("returns the operation result as JSON with the message ID, and is not cached", async () => {
    const cookie = await addSession();
    const response = await apiRequest("/api/ops/list_my_logs", {
      cookie,
      body: "{}",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    // list_my_logs is an agent tool. A person has no "own logs", so it is not available on the screen.
    expect(await response.json()).toEqual({
      status: "not_available",
      message_id: "A18",
    });
  });
});

describe("other paths", () => {
  it("answer 404", async () => {
    expect((await exports.default.fetch(`${ORIGIN}/nothing`)).status).toBe(404);
  });
});
