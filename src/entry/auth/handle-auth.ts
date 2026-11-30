// The screen login with GitHub, and the minimal pages around it.
//   GET /login                 the login page (S01)
//   GET /auth/github/login     goes to GitHub, with a state and a PKCE challenge kept in a cookie
//   GET /auth/github/callback  back from GitHub: checks the state, logs in, sets the login cookie
//   GET /                      the page after login, until the home screen exists
// See docs/04_design/02_internal/04_screen_detail.md「3-1. S01 ログイン」 and
// docs/04_design/02_internal/02_external_interface.md「9. GitHub」
import { SESSION_TTL_MS } from "../../shared/config";
import { pickLocale } from "../../shared/i18n";
import { randomPart } from "../../shared/ids";
import {
  completeGitHubLogin,
  githubAuthorizeUrl,
  isLoggedIn,
} from "../../ops/login";
import {
  LOGIN_STATE_COOKIE,
  SESSION_COOKIE,
  clearCookie,
  cookieValue,
  safeReturnPath,
  setCookie,
} from "./cookies";
import { PAGE_HEADERS, homePlaceholder, loginPage } from "./pages";

/** How long a login started at GitHub may take. */
const LOGIN_STATE_MAX_AGE_SECONDS = 600;

/** Serve the login paths. Returns null for other paths. */
export async function handleAuth(
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  const locale = pickLocale(request.headers.get("Accept-Language"));
  switch (url.pathname) {
    case "/login": {
      const returnPath = safeReturnPath(url.searchParams.get("return"));
      const error = url.searchParams.get("error");
      const loginHref = `/auth/github/login?return=${encodeURIComponent(returnPath)}`;
      return html(
        loginPage(
          locale,
          loginHref,
          error === "E01" || error === "E02" ? error : null,
        ),
      );
    }
    case "/auth/github/login":
      return startLogin(url, env);
    case "/auth/github/callback":
      return finishLogin(request, url, env);
    case "/":
      if (await isLoggedIn(env, cookieValue(request, SESSION_COOKIE)))
        return html(homePlaceholder(locale));
      return redirect("/login");
    default:
      return null;
  }
}

async function startLogin(url: URL, env: Env): Promise<Response> {
  const state = randomPart(32);
  const verifier = randomPart(64);
  const target = githubAuthorizeUrl(env, {
    redirect_uri: callbackUrl(url),
    state,
    code_challenge: await pkceChallenge(verifier),
  });
  const returnPath = safeReturnPath(url.searchParams.get("return"));
  const cookie = [state, verifier, encodeURIComponent(returnPath)].join(".");
  return redirect(target, [
    setCookie(LOGIN_STATE_COOKIE, cookie, LOGIN_STATE_MAX_AGE_SECONDS),
  ]);
}

async function finishLogin(
  request: Request,
  url: URL,
  env: Env,
): Promise<Response> {
  // The return path may contain dots, so only the first two dots split.
  const [state, verifier, ...rest] = (
    cookieValue(request, LOGIN_STATE_COOKIE) ?? ""
  ).split(".");
  const returnPath = rest.join(".");
  const code = url.searchParams.get("code");
  // The state must match the one this browser started with, so another site
  // cannot finish a login in this browser with its own code.
  if (
    code === null ||
    state === undefined ||
    verifier === undefined ||
    state !== url.searchParams.get("state")
  ) {
    return redirect("/login", [clearCookie(LOGIN_STATE_COOKIE)]);
  }
  const outcome = await completeGitHubLogin(env, {
    code,
    code_verifier: verifier,
    redirect_uri: callbackUrl(url),
    client_ip: request.headers.get("CF-Connecting-IP") ?? "unknown",
    device_name: (request.headers.get("User-Agent") ?? "").slice(0, 200),
  });
  const done = clearCookie(LOGIN_STATE_COOKIE);
  switch (outcome.kind) {
    case "ok":
      return redirect(safeReturnPath(decodeURIComponent(returnPath)), [
        done,
        setCookie(SESSION_COOKIE, outcome.session_token, SESSION_TTL_MS / 1000),
      ]);
    case "refused":
      return redirect("/login?error=E01", [done]);
    case "failed":
      return redirect("/login?error=E02", [done]);
    case "rate_limited":
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "60", "Set-Cookie": done },
      });
  }
}

function callbackUrl(url: URL): string {
  return `${url.origin}/auth/github/callback`;
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  return btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function html(body: string): Response {
  return new Response(body, { headers: PAGE_HEADERS });
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({
    Location: location,
    "Cache-Control": "no-store",
  });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}
