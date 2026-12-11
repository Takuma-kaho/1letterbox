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
import { AgentId, type CredentialId } from "../../shared/ids";
import {
  connectOAuthAgent,
  connectionsWithoutApp,
  reconnectChoices,
  recordConnectionApps,
  type ConnectInput,
} from "../../ops/connect-agent";
import { oauthAppOf, type OAuthApp } from "../../ops/oauth-app";
import { isLoggedIn } from "../../ops/login";
import { SESSION_COOKIE, cookieValue } from "./cookies";
import { PAGE_HEADERS, consentPage, errorPage } from "./pages";

export const AUTHORIZE_PATH = "/oauth/authorize";

/**
 * What OAuth gives to /mcp for a connection the user allowed: the credential
 * row of this one allowance.
 */
export type OAuthProps = { method: "oauth"; credential_id: CredentialId };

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
      await recordOlderApps(env, oauth);
      const [description, transaction, client] = await Promise.all([
        oauth.describeConsent(authRequest),
        oauth.beginConsent(authRequest),
        oauth.lookupClient(authRequest.clientId),
      ]);
      const app = oauthAppOf(authRequest.clientId, client);
      const agents = await reconnectChoices(env, app.app_key);
      const headers = new Headers(transaction.headers);
      for (const [name, value] of Object.entries(PAGE_HEADERS))
        headers.set(name, value);
      const body = consentPage(locale, {
        client_name: description.clientName,
        redirect_host: description.redirectHost,
        redirect_is_loopback: description.redirectIsLoopback,
        handle: transaction.handle,
        app_name: app.app_name,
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
      const agent = pickedAgent(form);
      if (agent === null) return new Response(null, { status: 400 });
      const approved = await oauth.approveConsent(request, handle);
      const client = await oauth.lookupClient(approved.request.clientId);
      const outcome = await connectOAuthAgent(env, {
        session_token: sessionToken,
        app: oauthAppOf(approved.request.clientId, client),
        agent,
      });
      if (outcome.kind === "invalid")
        return new Response(null, { status: 400 });
      if (outcome.kind !== "ok") return new Response(null, { status: 403 });
      const props: OAuthProps = {
        method: "oauth",
        credential_id: outcome.credential_id,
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

/**
 * The agent the user picked: "new" with the typed name, or an agent ID. A
 * pick is required, so the page cannot be sent with nothing chosen. Null for
 * anything else.
 */
function pickedAgent(form: FormData): ConnectInput["agent"] | null {
  const picked = form.get("agent");
  if (picked === "new") {
    const name = form.get("name");
    return { kind: "new", name: typeof name === "string" ? name : "" };
  }
  const agentId = AgentId.safeParse(picked);
  return agentId.success ? { kind: "existing", agent_id: agentId.data } : null;
}

/**
 * Find the apps of OAuth connections made before apps were recorded, from
 * the clients the OAuth library keeps. A client it cannot find is tried
 * again next time.
 */
async function recordOlderApps(env: Env, oauth: OAuthHelpers): Promise<void> {
  const connections = await connectionsWithoutApp(env);
  if (connections.length === 0) return;
  const clientIds = [...new Set(connections.map((c) => c.oauth_client_id))];
  const apps = new Map<string, OAuthApp>();
  await Promise.all(
    clientIds.map(async (clientId) => {
      try {
        const client = await oauth.lookupClient(clientId);
        if (client !== null) apps.set(clientId, oauthAppOf(clientId, client));
      } catch (error) {
        logEvent("client_lookup_failed", { error_name: errorNameOf(error) });
      }
    }),
  );
  const found = connections.flatMap((c) => {
    const app = apps.get(c.oauth_client_id);
    return app === undefined ? [] : [{ id: c.id, app }];
  });
  if (found.length > 0) await recordConnectionApps(env, found);
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}
