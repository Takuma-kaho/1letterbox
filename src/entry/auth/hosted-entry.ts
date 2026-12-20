import {
  browserAccounts,
  forgetCurrent,
  savedLogin,
  selectLogin,
} from "./browser-accounts";
import { handleGoogle } from "./handle-google";
import { accountInfo } from "../../ops/settings/subscription";
import * as login from "../../ops/auth/hosted";
import { sessionRoute, sessionTag, noticeKey } from "../../ops/auth/route";
import { pickLocale } from "../../shared/i18n";
import { randomPart } from "../../shared/ids";
import { SESSION_TTL_MS } from "../../shared/config";
import { handleWeb, SPA_HEADERS, isSpaRoute } from "../web/handle-web";
import { isSiteRoute, serveSite } from "../web/hosted-site";
import { hostedWeb } from "../web/hosted";
import { AUTHORIZE_PATH, handleConsent } from "./handle-consent";
import {
  ACTIVE,
  TRUST,
  activeName,
  SESSION_COOKIE,
  cookieValue,
  setCookie,
  clearCookie,
  safeReturnPath,
} from "./cookies";
import { pkceChallenge } from "./pkce";

const STEP = "__Host-onboard",
  ATTEMPT = "__Host-challenge";
const ttl = SESSION_TTL_MS / 1000;
function reply(
  result: {
    url?: string;
    step?: string;
    token?: string;
    trust?: string | null;
    backup?: string | null;
    options?: unknown;
  },
  redirect = false,
  attempt = false,
) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  if (result.step)
    headers.append(
      "Set-Cookie",
      setCookie(attempt ? ATTEMPT : STEP, result.step, 600),
    );
  if (result.token) {
    headers.append("Set-Cookie", clearCookie(STEP));
    headers.append("Set-Cookie", setCookie(SESSION_COOKIE, result.token, ttl));
  }
  if (result.trust)
    headers.append("Set-Cookie", setCookie(TRUST, result.trust, ttl));
  if (redirect) {
    headers.set("Location", result.url ?? "/");
    return new Response(null, { status: 303, headers });
  }
  return Response.json(
    { url: result.url, backup: result.backup, options: result.options },
    { headers },
  );
}
async function shell(response: Response, token?: string, notice?: string) {
  if (!response.ok) return response;
  return new Response(
    (await response.text()).replace(
      "<head>",
      '<head><meta name="edition" content="hosted">' +
        (token
          ? '<meta name="browser-slot" content="' +
            (await sessionTag(token)) +
            '"><meta name="notice-key" content="' +
            notice +
            '">'
          : ""),
    ),
    { headers: SPA_HEADERS },
  );
}
export async function hostedEntry(
  request: Request,
  env: Env,
  wait: (work: Promise<unknown>) => void,
): Promise<Response> {
  const {
    origin,
    pathname: path,
    searchParams: q,
    search,
  } = new URL(request.url);
  const session = cookieValue(request, SESSION_COOKIE);
  async function signedIn(
    result: Parameters<typeof reply>[0],
    redirect = false,
  ) {
    if (result.token && (session || cookieValue(request, ACTIVE))) {
      const { token, trust, ...rest } = result;
      const response = reply(rest, redirect);
      await selectLogin(request, env, response.headers, token, trust);
      response.headers.append("Set-Cookie", clearCookie(STEP));
      return response;
    }
    const response = reply(result, redirect);
    if (!result.token && result.trust && cookieValue(request, ACTIVE)) {
      response.headers.append("Set-Cookie", clearCookie(TRUST));
      response.headers.append(
        "Set-Cookie",
        setCookie(activeName(request, TRUST), result.trust, ttl),
      );
    }
    return response;
  }
  const step = cookieValue(request, STEP) ?? "";
  const get = request.method === "GET";
  const browser = {
    browser: (request.headers.get("User-Agent") ?? "").slice(0, 200),
    locale: pickLocale(request.headers.get("Accept-Language")),
    trusted: cookieValue(request, TRUST),
  };
  try {
    if (env.HOSTED_SITE && isSiteRoute(request.method, path))
      return serveSite(request, env);
    const expected = request.headers.get("X-1LB-Slot");
    if (expected && (!session || expected !== (await sessionTag(session))))
      return new Response(null, { status: 409 });
    if (path === "/api/account") {
      if (
        !get &&
        (request.method !== "POST" || request.headers.get("Origin") !== origin)
      )
        return new Response(null, { status: 403 });
      const data = await accountInfo(
        env,
        session,
        get ? undefined : await request.json(),
      );
      return data
        ? Response.json(data, { headers: { "Cache-Control": "no-store" } })
        : new Response(null, { status: 401 });
    }
    if (
      get &&
      (path === "/auth/google/start" || path === "/auth/google/callback")
    ) {
      const scoped = await sessionRoute(env, session);
      if (!scoped) return new Response(null, { status: 401 });
      return (
        (await handleGoogle(request, scoped)) ??
        new Response(null, { status: 404 })
      );
    }
    if (get && path.startsWith("/auth/start/")) {
      const value = safeReturnPath(q.get("return"));
      const back =
        value.startsWith("/oauth/authorize?") ||
        isSpaRoute(value.split("?")[0] ?? "")
          ? value
          : "/";
      const adding = q.get("add") === "1";
      if (!adding && session && (await sessionRoute(env, session)))
        return reply({ url: back }, true);
      const verifier = randomPart(64);
      return reply(
        await login.start(
          env,
          path.slice(12),
          q.get("mode") ?? "login",
          back,
          request.headers.get("CF-Connecting-IP") ?? "unknown",
          verifier,
          await pkceChallenge(verifier),
          adding,
        ),
        true,
      );
    }
    if (get && path.startsWith("/auth/return/"))
      return await signedIn(
        await login.finish(
          env,
          step,
          path.slice(13),
          q.get("state") ?? "",
          q.get("code") ?? "",
          browser,
          (owner) => savedLogin(request, env, owner),
        ),
        true,
      );
    if (get && path === "/auth/pending")
      return Response.json(await login.pending(env, step), {
        headers: { "Cache-Control": "no-store" },
      });
    if (path.startsWith("/auth/")) {
      if (request.method !== "POST" || request.headers.get("Origin") !== origin)
        return new Response(null, { status: 403 });
      const raw = await request.text();
      if (raw.length > 65536) return new Response(null, { status: 413 });
      const body: unknown = JSON.parse(raw);
      if (path === "/auth/accounts")
        return await browserAccounts(request, env, body);
      if (path === "/auth/withdraw/start") {
        const verifier = randomPart(64);
        return reply(
          await login.startWithdrawal(
            env,
            session,
            body,
            verifier,
            await pkceChallenge(verifier),
          ),
        );
      }
      if (path === "/auth/withdraw") {
        await login.withdraw(env, session, step, body);
        const response = reply({ url: "/login" });
        for (const name of [SESSION_COOKIE, STEP, TRUST, ATTEMPT])
          response.headers.append("Set-Cookie", clearCookie(name));
        await forgetCurrent(request, env, response.headers);
        return response;
      }
      if (path === "/auth/contact")
        return reply(await login.contact(env, step, body));
      if (path === "/auth/enroll")
        return await signedIn(await login.enroll(env, step, body, browser));
      if (path === "/auth/options")
        return reply(
          await login.options(env, step, session, body),
          false,
          true,
        );
      if (path === "/auth/verify")
        return await signedIn(
          await login.verify(
            env,
            step,
            cookieValue(request, ATTEMPT) ?? "",
            session,
            body,
            browser,
          ),
        );
      return new Response(null, { status: 404 });
    }
    if (get && path === "/logged-out") {
      const response = reply({ url: "/login" }, true);
      if (session && (await sessionRoute(env, session)))
        return reply({ url: "/" }, true);
      for (const name of [SESSION_COOKIE, STEP, TRUST, ATTEMPT])
        response.headers.append("Set-Cookie", clearCookie(name));
      await forgetCurrent(request, env, response.headers);
      return response;
    }
    if (get && ["/login", "/signup", "/join", "/verify"].includes(path))
      return shell(await env.ASSETS.fetch(new URL("/index.html", origin)));
    if (path === AUTHORIZE_PATH || isSpaRoute(path)) {
      const scoped = await sessionRoute(env, session);
      if (!scoped || !session) {
        if (
          path === "/" &&
          env.HOSTED_SITE &&
          (get || request.method === "HEAD")
        )
          return serveSite(request, env);
        return get
          ? reply(
              { url: "/login?return=" + encodeURIComponent(path + search) },
              true,
            )
          : new Response(null, { status: 401 });
      }
      if (path === AUTHORIZE_PATH)
        return (
          (await handleConsent(request, scoped, env.OAUTH_PROVIDER, wait)) ??
          new Response(null, { status: 404 })
        );
      const page = await handleWeb(request, scoped);
      if (!page) return new Response(null, { status: 404 });
      const response = await shell(page, session, await noticeKey(scoped));
      response.headers.append(
        "Set-Cookie",
        setCookie(activeName(request), session, ttl),
      );
      return response;
    }
    if (!path.startsWith("/api/")) {
      const asset = await handleWeb(request, env);
      if (asset) return asset;
      if (
        env.HOSTED_SITE &&
        path.startsWith("/assets/") &&
        (get || request.method === "HEAD")
      )
        return serveSite(request, env);
    }
  } catch {
    if (get && /^\/auth\/(return|start)\//.test(path))
      return reply({ url: "/login?error=failed" }, true);
    return new Response(null, { status: 400 });
  }
  return hostedWeb(request, env);
}
