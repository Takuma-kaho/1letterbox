// Shared authenticated API and file routes. Hosted registration is handled in hosted-entry.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」
import { hostedDownload } from "../../ops/mails/hosted-links";
import { FILE_LINK_PREFIX } from "../../shared/file-link";
import { systemClock } from "../../shared/clock";
import { fileResponse } from "../files/handle-file-link";
import { sessionRoute } from "../../ops/auth/route";
import { handleApi } from "../api/handle-api";
import { SESSION_TTL_MS } from "../../shared/config";
import {
  cookieValue,
  SESSION_COOKIE,
  activeName,
  setCookie,
} from "../auth/cookies";
import { handleWeb } from "./handle-web";

/** Keep login setup, update controls and unscoped downloads off this path. */
export async function hostedWeb(request: Request, env: Env): Promise<Response> {
  const { pathname, origin } = new URL(request.url);
  const api = pathname.startsWith("/api/");
  if (pathname.startsWith(FILE_LINK_PREFIX)) {
    if (request.method !== "GET") return new Response(null, { status: 405 });
    const file = await hostedDownload(
      env,
      pathname.slice(FILE_LINK_PREFIX.length),
      systemClock.now(),
    );
    return file
      ? fileResponse(file.body, file.name)
      : new Response(null, { status: 404 });
  }
  if (
    pathname.startsWith("/api/ops/") &&
    request.headers.get("Origin") !== origin
  )
    return new Response(null, { status: 403 });
  const token = cookieValue(request, SESSION_COOKIE);
  const scoped = await sessionRoute(env, token);
  if (!scoped) return new Response(null, { status: 401 });
  if (api) {
    const response = await handleApi(request, scoped);
    if (
      token &&
      response.ok &&
      pathname.startsWith("/api/ops/") &&
      pathname !== "/api/ops/revoke_session"
    ) {
      response.headers.append(
        "Set-Cookie",
        setCookie(activeName(request), token, SESSION_TTL_MS / 1000),
      );
    }
    return response;
  }
  return (
    (await handleWeb(request, scoped)) ?? new Response(null, { status: 404 })
  );
}
