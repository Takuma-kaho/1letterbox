// The public site shares the app origin but never needs a login credential.
// See docs/04_design/02_internal/00_internal_design.md「4-1. 入ってくる道」
import { cookieValue } from "../auth/cookies";

const publicPage =
  /^\/(?:en|ko|zh-hans|zh-hant|es|pt|fr|de|help|contact|privacy|terms|tokushoho)(?:\/|$)/;

export function isSiteRoute(method: string, path: string) {
  if (path === "/api/contact") return method === "POST";
  return (
    (method === "GET" || method === "HEAD") &&
    (publicPage.test(path) ||
      path === "/go/login" ||
      path === "/_langs.json" ||
      path.startsWith("/login/") ||
      path.startsWith("/signup/"))
  );
}

export async function serveSite(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (!env.HOSTED_SITE || url.origin !== env.HOSTED_SITE_ORIGIN)
    return new Response(null, { status: 503 });
  const headers = new Headers();
  const lang = cookieValue(request, "lang");
  if (lang && /^[a-zA-Z-]{2,12}$/.test(lang))
    headers.set("Cookie", "lang=" + lang);
  const language = request.headers.get("Accept-Language");
  if (language) headers.set("Accept-Language", language);
  if (request.method === "POST") {
    if (request.headers.get("Origin") !== url.origin)
      return new Response(null, { status: 403 });
    for (const name of ["Content-Type", "CF-Connecting-IP"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
  }
  // Only the contact receipt uses query parameters across a locale redirect.
  if (url.pathname !== "/contact/sent/") url.search = "";
  const page = await env.HOSTED_SITE.fetch(
    new Request(url, {
      method: request.method,
      headers,
      body: request.body,
      redirect: "manual",
    }),
  );
  const result = new Headers(page.headers);
  result.delete("Set-Cookie");
  result.set(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  result.set("X-Content-Type-Options", "nosniff");
  result.set("Referrer-Policy", "same-origin");
  if (url.pathname === "/") {
    result.set("Cache-Control", "private, no-store");
    result.set("Vary", "Cookie, Accept-Language");
  }
  return new Response(page.body, { status: page.status, headers: result });
}
