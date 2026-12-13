// Serves the built React screen app (dist/web) through Workers Static Assets.
// Worker routes (/mcp, /oauth/*, /api/*, /login, /auth/*) run before this
// handler, so static assets can never shadow API or auth endpoints.
// Known SPA routes (including /approvals and /approvals/{id}) require a valid
// login cookie and always receive strict SPA security headers; unknown paths
// return null so the Worker answers 404.
// See docs/04_design/02_internal/04_screen_detail.md「2-1. 画面の道（URL）」
import { isLoggedIn } from "../../ops/login";
import { SESSION_COOKIE, cookieValue, safeReturnPath } from "../auth/cookies";

const ASSET_PREFIX = "/assets/";

/**
 * Files at the top of the site, served without a login: the service worker
 * (it must be at the top to handle notices for the whole app), the app
 * manifest, license notices and icons for the home screen. None holds user data.
 */
const PUBLIC_FILES: ReadonlyMap<string, string> = new Map([
  // Checked again on each visit, so a new version takes over soon.
  ["/sw.js", "no-cache"],
  ["/licenses.txt", "no-cache"],
  ["/manifest.webmanifest", "public, max-age=3600"],
  ["/logo.png", "public, max-age=86400"],
  ["/icon-192.png", "public, max-age=86400"],
  ["/icon-512.png", "public, max-age=86400"],
  ["/apple-touch-icon.png", "public, max-age=86400"],
  ["/login-bg-desktop.jpg", "public, max-age=86400"],
  ["/login-bg-tablet.jpg", "public, max-age=86400"],
  ["/login-bg-mobile.jpg", "public, max-age=86400"],
]);

/**
 * Security headers for the SPA shell HTML: scripts, styles, and connections
 * are restricted to this origin only (no unsafe-inline), no framing, no MIME
 * sniffing, and no caching of HTML responses.
 */
export const SPA_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https: http:; frame-src 'self'; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Cache-Control": "no-store",
};

const SPA_ROUTE_PATTERNS: readonly RegExp[] = [
  /^\/$/,
  /^\/approvals(?:\/[A-Za-z0-9_-]+)?$/,
  /^\/agents\/[A-Za-z0-9_-]+$/,
  /^\/mail(?:\/[A-Za-z0-9_-]+)?$/,
  /^\/quarantine(?:\/[A-Za-z0-9_-]+)?$/,
  /^\/(?:settings|connections|notifications|logs)$/,
];

function isSpaRoute(pathname: string): boolean {
  return SPA_ROUTE_PATTERNS.some((pattern) => pattern.test(pathname));
}

/** Serve built static assets and authenticated SPA routes. Returns null for unknown paths. */
export async function handleWeb(
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);

  if (url.pathname.startsWith(ASSET_PREFIX)) {
    const asset = await env.ASSETS.fetch(request);
    if (!asset.ok) return null;
    const headers = new Headers(asset.headers);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "same-origin");
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    return new Response(asset.body, { status: asset.status, headers });
  }

  const publicCache = PUBLIC_FILES.get(url.pathname);
  if (publicCache !== undefined) {
    const asset = await env.ASSETS.fetch(request);
    if (!asset.ok) return null;
    const headers = new Headers(asset.headers);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Cache-Control", publicCache);
    return new Response(asset.body, { status: asset.status, headers });
  }

  if (!isSpaRoute(url.pathname)) return null;

  if (!(await isLoggedIn(env, cookieValue(request, SESSION_COOKIE)))) {
    const location =
      url.pathname === "/" && url.search === ""
        ? "/login"
        : `/login?return=${encodeURIComponent(safeReturnPath(url.pathname + url.search))}`;
    return new Response(null, {
      status: 302,
      headers: { Location: location, "Cache-Control": "no-store" },
    });
  }

  const indexRequest = new Request(new URL("/index.html", url.origin), {
    method: request.method,
  });
  const indexResponse = await env.ASSETS.fetch(indexRequest);
  if (!indexResponse.ok) return new Response(null, { status: 500 });
  return new Response(indexResponse.body, {
    status: 200,
    headers: SPA_HEADERS,
  });
}
