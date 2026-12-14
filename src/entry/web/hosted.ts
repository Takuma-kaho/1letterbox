// Hosted Web requests for existing accounts only. Provisioning comes in stage 2.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」
import { sessionRoute } from "../../ops/auth/route";
import { handleApi } from "../api/handle-api";
import { cookieValue, SESSION_COOKIE } from "../auth/cookies";
import { handleWeb } from "./handle-web";

/** Keep login setup, update controls and unscoped downloads off this path. */
export async function hostedWeb(request: Request, env: Env): Promise<Response> {
  const { pathname, origin } = new URL(request.url);
  const api = pathname.startsWith("/api/");
  if (api && !pathname.startsWith("/api/ops/"))
    return new Response(null, { status: 404 });
  if (
    api &&
    (pathname === "/api/ops/export_data" ||
      request.headers.get("Origin") !== origin)
  )
    return new Response(null, { status: 403 });
  const token = cookieValue(request, SESSION_COOKIE);
  const scoped = await sessionRoute(env, token);
  if (!scoped) return new Response(null, { status: 401 });
  if (api) return handleApi(request, scoped);
  return (
    (await handleWeb(request, scoped)) ?? new Response(null, { status: 404 })
  );
}
