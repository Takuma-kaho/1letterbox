// The OAuth consent page, where the logged-in user allows an agent to
// connect.
//   GET  /oauth/authorize  shows the page (or goes to /login first)
//   POST /oauth/authorize  the user's decision
// The OAuth library binds the page to this browser with a cookie and a
// one-time handle, and forbids framing it.
// See docs/04_design/02_internal/02_external_interface.md「3-1. つなぎ方」 and
// docs/04_design/01_external/07_security.md「4-2. エージェント」
import {
  AuthorizationError,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { pickLocale } from "../../shared/i18n";
import { errorNameOf, logEvent } from "../../shared/logger";
import { AgentId } from "../../shared/ids";
import { connectOAuthAgent, reconnectChoices } from "../../ops/connect-agent";
import { isLoggedIn } from "../../ops/login";
import { SESSION_COOKIE, cookieValue } from "./cookies";
import { PAGE_HEADERS, consentPage, errorPage } from "./pages";

export const AUTHORIZE_PATH = "/oauth/authorize";

/** What OAuth gives to /mcp for a connection the user allowed. */
export type OAuthProps = { method: "oauth"; client_id: string };

/** Serve the consent paths. Returns null for other paths. */
export async function handleConsent(
  request: Request,
  env: Env,
  oauth: OAuthHelpers,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== AUTHORIZE_PATH) return null;
  const locale = pickLocale(request.headers.get("Accept-Language"));
  const sessionToken = cookieValue(request, SESSION_COOKIE);
  try {
    if (request.method === "GET") {
      if (!(await isLoggedIn(env, sessionToken))) {
        return redirect(
          `/login?return=${encodeURIComponent(url.pathname + url.search)}`,
        );
      }
      const authRequest = await oauth.parseAuthRequest(request);
      const [description, transaction, agents] = await Promise.all([
        oauth.describeConsent(authRequest),
        oauth.beginConsent(authRequest),
        reconnectChoices(env),
      ]);
      const headers = new Headers(transaction.headers);
      for (const [name, value] of Object.entries(PAGE_HEADERS))
        headers.set(name, value);
      const body = consentPage(locale, {
        client_name: description.clientName,
        redirect_host: description.redirectHost,
        redirect_is_loopback: description.redirectIsLoopback,
        handle: transaction.handle,
        agents,
      });
      return new Response(body, { headers });
    }

    if (request.method === "POST") {
      // The decision must come from this app's own page and a current login.
      if (
        request.headers.get("Origin") !== url.origin ||
        sessionToken === null
      ) {
        return new Response(null, { status: 403 });
      }
      const form = await request.formData();
      const handle = form.get("handle");
      if (typeof handle !== "string")
        return new Response(null, { status: 400 });

      if (form.get("decision") !== "allow") {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      // "new" (or no choice) registers a new agent; an agent ID reconnects it.
      const picked = form.get("agent");
      const reconnectId =
        picked === null || picked === "new" ? null : AgentId.safeParse(picked);
      if (reconnectId !== null && !reconnectId.success)
        return new Response(null, { status: 400 });
      const approved = await oauth.approveConsent(request, handle);
      const client = await oauth.lookupClient(approved.request.clientId);
      const outcome = await connectOAuthAgent(env, {
        session_token: sessionToken,
        client_id: approved.request.clientId,
        client_name: client?.clientName ?? approved.request.clientId,
        ...(reconnectId === null
          ? {}
          : { reconnect_agent_id: reconnectId.data }),
      });
      if (outcome.kind === "invalid")
        return new Response(null, { status: 400 });
      if (outcome.kind !== "ok") return new Response(null, { status: 403 });
      const props: OAuthProps = {
        method: "oauth",
        client_id: approved.request.clientId,
      };
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: outcome.agent_id,
        metadata: {},
        scope: approved.request.scope,
        props,
      });
      const headers = new Headers(approved.headers);
      headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers });
    }
    return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  } catch (error) {
    // Errors the OAuth library knows about go back to the client when it
    // says so. Anything else shows a page without details.
    if (error instanceof AuthorizationError && error.redirectTo !== undefined)
      return redirect(error.redirectTo);
    logEvent("consent_failed", { error_name: errorNameOf(error) });
    return new Response(errorPage(locale), {
      status: 400,
      headers: PAGE_HEADERS,
    });
  }
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}
