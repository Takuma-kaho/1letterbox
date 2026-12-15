import { edition } from "../../shared/tenant";
import { sha256Hex } from "../../shared/crypto";
// Connecting sending from a personal Gmail address with Google's sign-in.
//   GET /auth/google/start?address_id=  goes to Google, with a state and a PKCE challenge kept in a cookie
//   GET /auth/google/callback           back from Google: checks the state, keeps the refresh token
// Both need the screen login. The result goes back to the Mail connections
// section as `?send=ok` or `?send={message ID}`.
// See docs/04_design/02_internal/04_screen_detail.md「3-8. S06 メールの接続（S07 設定の「メール連携」タブ）」 and
// docs/04_design/02_internal/02_external_interface.md「6-1. 送信をつなぐ（Googleのログイン連携）」
import {
  completeSending,
  isGoogleSet,
  startSending,
} from "../../ops/connections/connect-sending";
import { AddressId, randomPart } from "../../shared/ids";
import {
  GOOGLE_STATE_COOKIE,
  SESSION_COOKIE,
  clearCookie,
  cookieValue,
  setCookie,
} from "./cookies";
import { pkceChallenge } from "./pkce";

/** How long a sign-in started at Google may take. */
const STATE_MAX_AGE_SECONDS = 600;
const BACK = "/settings?tab=connections";
const LOGIN = `/login?return=${encodeURIComponent(BACK)}`;

/** Serve the Google sign-in paths. Returns null for other paths. */
export async function handleGoogle(
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  switch (url.pathname) {
    case "/auth/google/start":
      return start(request, url, env);
    case "/auth/google/callback":
      return finish(request, url, env);
    default:
      return null;
  }
}

async function start(request: Request, url: URL, env: Env): Promise<Response> {
  const session = cookieValue(request, SESSION_COOKIE);
  if (session === null) return redirect(LOGIN);
  // Without the Google settings, there is nothing to sign in to.
  if (!isGoogleSet(env)) return redirect(`${BACK}&send=E02`);
  const addressId = AddressId.safeParse(url.searchParams.get("address_id"));
  if (!addressId.success) return redirect(BACK);
  const state = randomPart(32);
  const verifier = randomPart(64);
  const started = await startSending(env, {
    session_token: session,
    address_id: addressId.data,
    redirect_uri: callbackUrl(url),
    state,
    code_challenge: await pkceChallenge(verifier),
  });
  if (started.kind === "unauthorized") return redirect(LOGIN);
  if (started.kind === "not_found") return redirect(BACK);
  const cookie = [
    state,
    verifier,
    addressId.data,
    ...(edition(env) === "hosted"
      ? [await sha256Hex(session + ":" + state)]
      : []),
  ].join(".");
  return redirect(started.url, [
    setCookie(GOOGLE_STATE_COOKIE, cookie, STATE_MAX_AGE_SECONDS),
  ]);
}

async function finish(request: Request, url: URL, env: Env): Promise<Response> {
  const done = clearCookie(GOOGLE_STATE_COOKIE);
  const [state, verifier, rawAddressId, binding] = (
    cookieValue(request, GOOGLE_STATE_COOKIE) ?? ""
  ).split(".");
  const session = cookieValue(request, SESSION_COOKIE);
  const code = url.searchParams.get("code");
  const addressId = AddressId.safeParse(rawAddressId);
  // The state must match the one this browser started with, so another site
  // cannot connect its own Google account in this browser.
  if (
    session === null ||
    code === null ||
    state === undefined ||
    verifier === undefined ||
    !addressId.success ||
    state !== url.searchParams.get("state") ||
    (edition(env) === "hosted" &&
      binding !== (await sha256Hex(session + ":" + state)))
  )
    return redirect(BACK, [done]);

  const outcome = await completeSending(env, {
    session_token: session,
    address_id: addressId.data,
    code,
    code_verifier: verifier,
    redirect_uri: callbackUrl(url),
  });
  switch (outcome.kind) {
    case "ok":
      return redirect(`${BACK}&send=ok`, [done]);
    case "wrong_account":
      return redirect(
        `${BACK}&send=E04&address_id=${encodeURIComponent(addressId.data)}`,
        [done],
      );
    case "unauthorized":
      return redirect(LOGIN, [done]);
    case "failed":
      return redirect(`${BACK}&send=E02`, [done]);
    case "no_send_scope":
      return redirect(`${BACK}&send=E05`, [done]);
    case "not_found":
      return redirect(BACK, [done]);
  }
}

function callbackUrl(url: URL): string {
  return `${url.origin}/auth/google/callback`;
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({
    Location: location,
    "Cache-Control": "no-store",
  });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}
