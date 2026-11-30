// The screen API at /api/ops/{operation}. The screen sends the input as JSON
// with POST, and the login cookie comes with it. The common request flow
// checks the cookie and that the call comes from the app's own site.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」 and
// docs/04_design/01_external/10_operation_list.md「2-3. 権限と設定」
import { runOperation } from "../../ops/run-operation";

const PATH_PREFIX = "/api/ops/";

/** The name of the login cookie. `__Host-` keeps it to this site, over HTTPS, for every path. */
export const SESSION_COOKIE = "__Host-session";

/** Serve one screen API request. */
export async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(PATH_PREFIX))
    return new Response(null, { status: 404 });
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }

  const outcome = await runOperation(env, {
    channel: "api",
    session_token: cookieValue(request, SESSION_COOKIE),
    origin: request.headers.get("Origin"),
    host_origin: url.origin,
    operation: url.pathname.slice(PATH_PREFIX.length),
    input,
  });
  switch (outcome.kind) {
    case "result":
      return Response.json(outcome.result, {
        headers: { "Cache-Control": "no-store" },
      });
    case "unauthorized":
      return new Response(null, { status: 401 });
    case "forbidden":
      return new Response(null, { status: 403 });
    case "failed":
      return new Response(null, { status: 500 });
  }
}

/** The value of one cookie, or null. */
export function cookieValue(request: Request, name: string): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}
