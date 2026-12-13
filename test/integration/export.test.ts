// The export file through the real Worker: the stream comes from the data
// store to the browser, and failures answer as other operations do.
import { exports } from "cloudflare:workers";
import {
  TextWriter,
  Uint8ArrayReader,
  ZipReader,
} from "@zip.js/zip.js/lib/zip-core-custom.js";
import { describe, expect, it } from "vitest";
import { ORIGIN, addSession } from "../helpers/app";

function exportRequest(
  cookie: string,
  body: unknown,
  origin: string | null = ORIGIN,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Cookie: `__Host-session=${cookie}`,
  };
  if (origin !== null) headers.Origin = origin;
  return exports.default.fetch(`${ORIGIN}/api/ops/export_data`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("POST /api/ops/export_data", () => {
  it("answers with the encrypted zip as a download", async () => {
    const cookie = await addSession();
    const response = await exportRequest(cookie, {
      password: "a long enough password",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="1letterbox-export-\d{4}-\d{2}-\d{2}\.zip"/,
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    const reader = new ZipReader(new Uint8ArrayReader(bytes), {
      password: "a long enough password",
    });
    const entries = await reader.getEntries();
    const manifest = entries.find((e) => e.filename === "manifest.json");
    if (manifest === undefined || manifest.directory)
      throw new Error("No manifest in the zip.");
    expect(await manifest.getData(new TextWriter())).toContain(
      '"format": "1letterbox-export"',
    );
  });

  it("answers a short password with JSON, as other operations do", async () => {
    const cookie = await addSession();
    const response = await exportRequest(cookie, { password: "short" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "invalid_input" });
  });

  it("refuses another site and a missing login", async () => {
    const cookie = await addSession();
    const other = await exportRequest(
      cookie,
      { password: "a long enough password" },
      "https://evil.example",
    );
    expect(other.status).toBe(403);
    const noLogin = await exportRequest("not-a-session", {
      password: "a long enough password",
    });
    expect(noLogin.status).toBe(401);
  });
});
