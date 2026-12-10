import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { makeFileLinkPath } from "../../shared/file-link";
import { randomPart } from "../../shared/ids";
import { handleFileLink } from "./handle-file-link";

const NOW = 1_796_350_000_000;

function request(path: string, method = "GET") {
  return new Request(`https://box.example.com${path}`, { method });
}

describe("file links", () => {
  it("serves the file as a download until the link expires", async () => {
    const key = `usr_${randomPart(16)}/m_1/a_1`;
    await env.FILES.put(key, "%PDF-1.7 made-up");
    const path = await makeFileLinkPath(env.ENCRYPTION_KEY, {
      content_key: key,
      name: "請求書.pdf",
      type: "text/html",
      expires_at: NOW + 1_000,
    });
    const served = await handleFileLink(request(path), env, NOW);
    expect(served?.status).toBe(200);
    expect(await served?.text()).toBe("%PDF-1.7 made-up");
    // Never shown as a page, whatever type the sender gave.
    expect(served?.headers.get("Content-Type")).toBe(
      "application/octet-stream",
    );
    expect(served?.headers.get("Content-Disposition")).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent("請求書.pdf")}`,
    );
    expect(served?.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(
      (await handleFileLink(request(path), env, NOW + 1_000))?.status,
    ).toBe(404);
    expect(
      (await handleFileLink(request(path, "POST"), env, NOW))?.status,
    ).toBe(405);
  });

  it("answers 404 for a changed link or a file that is gone, and ignores other paths", async () => {
    const path = await makeFileLinkPath(env.ENCRYPTION_KEY, {
      content_key: `usr_${randomPart(16)}/gone`,
      name: "a.pdf",
      type: "application/pdf",
      expires_at: NOW + 1_000,
    });
    expect((await handleFileLink(request(path), env, NOW))?.status).toBe(404);
    expect(
      (await handleFileLink(request(`${path.slice(0, -2)}00`), env, NOW))
        ?.status,
    ).toBe(404);
    expect(await handleFileLink(request("/elsewhere"), env, NOW)).toBeNull();
  });
});
