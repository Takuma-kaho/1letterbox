import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ORIGIN, addSession } from "../helpers/app";

function get(path: string, headers: Record<string, string> = {}) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    headers,
    redirect: "manual",
  });
}

describe("Web SPA delivery and routing priority", () => {
  it("redirects unauthenticated SPA routes to /login with a safe return path", async () => {
    const mail = await get("/mail?tab=quarantine");
    expect(mail.status).toBe(302);
    expect(mail.headers.get("Location")).toBe(
      "/login?return=%2Fmail%3Ftab%3Dquarantine",
    );

    const agent = await get("/agents/ag_123");
    expect(agent.status).toBe(302);
    expect(agent.headers.get("Location")).toBe(
      "/login?return=%2Fagents%2Fag_123",
    );
  });

  it("serves the SPA shell with strict CSP headers to a logged-in user and serves built assets", async () => {
    const token = await addSession();
    const response = await get("/mail", { Cookie: `__Host-session=${token}` });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );
    const csp = response.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("manifest-src 'self'");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const html = await response.text();
    expect(html).toContain('<div id="root"></div>');

    const match = html.match(/src="(\/assets\/[^"]+\.js)"/);
    expect(match?.[1]).toBeDefined();
    const asset = await get(match?.[1] ?? "/assets/missing.js");
    expect(asset.status).toBe(200);
    expect(asset.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(asset.headers.get("Cache-Control")).toContain("immutable");
  });

  it("serves code, brand and third-party notices without a login", async () => {
    const response = await get("/licenses.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/plain");
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    const text = await response.text();
    expect(text).toContain("Apache License");
    expect(text).toContain("1LetterBox brand policy");
    expect(text).toContain("1LetterBox third-party notices");
  });

  it("serves the service worker, manifest, icons and authentication texture without a login", async () => {
    const sw = await get("/sw.js");
    expect(sw.status).toBe(200);
    expect(sw.headers.get("Cache-Control")).toBe("no-cache");
    expect(sw.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await sw.text()).toContain('addEventListener("push"');
    const manifest = await get("/manifest.webmanifest");
    expect(manifest.status).toBe(200);
    expect(await manifest.json()).toMatchObject({ display: "standalone" });
    expect((await get("/logo.png")).status).toBe(200);
    expect((await get("/apple-touch-icon.png")).status).toBe(200);
    const grain = await get("/auth-grain.svg");
    expect(grain.status).toBe(200);
    expect(grain.headers.get("Content-Type")).toContain("image/svg+xml");
    expect((await get("/login-bg-desktop.jpg")).status).toBe(404);
    expect((await get("/login-bg-tablet.jpg")).status).toBe(404);
    expect((await get("/login-bg-mobile.jpg")).status).toBe(404);
    // Other top-level files are not served.
    expect((await get("/index.html")).status).toBe(404);
  });

  it("hands /approvals to the SPA, keeps Worker routes (/login, /api/*) ahead of static assets, and returns 404 for unknown paths", async () => {
    const token = await addSession();

    const login = await get("/login", { "Accept-Language": "en" });
    expect(login.status).toBe(200);
    expect(login.headers.get("Content-Security-Policy")).toContain(
      "style-src 'unsafe-inline'",
    );

    const unauthApprovals = await get("/approvals");
    expect(unauthApprovals.status).toBe(302);
    expect(unauthApprovals.headers.get("Location")).toBe(
      "/login?return=%2Fapprovals",
    );

    const approvals = await get("/approvals", {
      Cookie: `__Host-session=${token}`,
    });
    expect(approvals.status).toBe(200);
    expect(approvals.headers.get("Content-Security-Policy")).not.toContain(
      "unsafe-inline",
    );
    expect(await approvals.text()).toContain('<div id="root"></div>');

    const postApprovals = await exports.default.fetch(`${ORIGIN}/approvals`, {
      method: "POST",
      headers: { Cookie: `__Host-session=${token}`, Origin: ORIGIN },
    });
    expect(postApprovals.status).toBe(404);

    const missingAsset = await get("/assets/does-not-exist.js");
    expect(missingAsset.status).toBe(404);

    const unknown = await get("/unknown", {
      Cookie: `__Host-session=${token}`,
    });
    expect(unknown.status).toBe(404);
  });
});
