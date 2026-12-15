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
  type AuthRequest,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { pickLocale, type Locale } from "../../shared/i18n";
import { errorNameOf, logEvent } from "../../shared/logger";
import { AgentId, type CredentialId } from "../../shared/ids";
import { sha256Hex } from "../../shared/crypto";
import {
  agentName,
  connectOAuthAgent,
  connectionsWithoutApp,
  earlierDecision,
  isNewNameTaken,
  reconnectChoices,
  recordConnectionApps,
  rememberConsentRedirect,
  type ConnectInput,
} from "../../ops/agents/connect-agent";
import { oauthAppOf, type OAuthApp } from "../../ops/auth/oauth-app";
import { isLoggedIn } from "../../ops/auth/login";
import { SESSION_COOKIE, cookieValue } from "./cookies";
import { PAGE_HEADERS, consentPage, errorPage } from "./pages";

export const AUTHORIZE_PATH = "/oauth/authorize";

/**
 * How long the page waits for the apps of older connections. The rest is
 * found after the page is sent, and used from the next time.
 */
const OLDER_APPS_WAIT_MS = 1_000;

/**
 * A second decision from a page whose first one is still being finished
 * waits this long, checking this often, for the first's redirect. When the
 * first made no connection, it stops after the shorter wait.
 */
const EARLIER_DECISION_WAIT_MS = 3_000;
const EARLIER_DECISION_NONE_WAIT_MS = 500;
const EARLIER_DECISION_STEP_MS = 150;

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
  waitUntil: (work: Promise<unknown>) => void,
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
      const older = recordOlderApps(env, oauth);
      waitUntil(older);
      await Promise.race([older, delay(OLDER_APPS_WAIT_MS)]);
      const transaction = await oauth.beginConsent(authRequest);
      return await renderConsent(
        env,
        oauth,
        locale,
        url,
        authRequest,
        transaction.handle,
        transaction.headers,
        null,
      );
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
      // The page's handle with this login: a second decision gets the
      // first's redirect only from the same login.
      const consentHash = await sha256Hex(`${handle}:${sessionToken}`);
      if (agent.kind === "new") {
        // A taken name brings the page back, before the page's handle is
        // used up. The request is read again from the form's address. The
        // page lists the agents, so the login is checked first.
        if (!(await isLoggedIn(env, sessionToken)))
          return new Response(null, { status: 403 });
        const authRequest = await oauth.parseAuthRequest(request);
        const app = oauthAppOf(
          authRequest.clientId,
          await oauth.lookupClient(authRequest.clientId),
        );
        const name = agentName(
          agent.name.trim() === "" ? app.app_name : agent.name,
        );
        if (await isNewNameTaken(env, { name, consent_hash: consentHash }))
          return await renderConsent(
            env,
            oauth,
            locale,
            url,
            authRequest,
            handle,
            new Headers(),
            agent.name,
          );
      }
      let approved;
      try {
        approved = await oauth.approveConsent(request, handle);
      } catch (error) {
        // The page's handle was used: a second press of Allow goes back to
        // the app the same way as the first.
        const earlier =
          error instanceof AuthorizationError &&
          (await isLoggedIn(env, sessionToken))
            ? await waitForEarlierRedirect(env, consentHash)
            : null;
        if (earlier === null) throw error;
        return redirect(earlier);
      }
      const client = await oauth.lookupClient(approved.request.clientId);
      const outcome = await connectOAuthAgent(env, {
        session_token: sessionToken,
        consent_hash: consentHash,
        app: oauthAppOf(approved.request.clientId, client),
        agent,
      });
      if (outcome.kind === "limit") {
        // The last slot was filled after rendering. The old handle is spent.
        const next = await oauth.beginConsent(approved.request);
        return await renderConsent(
          env,
          oauth,
          locale,
          url,
          approved.request,
          next.handle,
          next.headers,
          null,
        );
      }
      if (outcome.kind === "unavailable")
        return new Response(errorPage(locale), {
          status: 503,
          headers: PAGE_HEADERS,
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
        // The agent's older connections are cut off when the app swaps this
        // code for its tokens (finishConnection), not here.
        revokeExistingGrants: false,
      });
      await rememberConsentRedirect(env, outcome.credential_id, redirectTo);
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
 * The consent page for a request. `takenName` is the name sent for a new
 * agent that another agent has, or null.
 */
async function renderConsent(
  env: Env,
  oauth: OAuthHelpers,
  locale: Locale,
  url: URL,
  authRequest: AuthRequest,
  handle: string,
  baseHeaders: Headers,
  takenName: string | null,
): Promise<Response> {
  const [description, client] = await Promise.all([
    oauth.describeConsent(authRequest),
    oauth.lookupClient(authRequest.clientId),
  ]);
  const app = oauthAppOf(authRequest.clientId, client);
  const { agents, limit } = await reconnectChoices(env, app.app_key);
  const appNameTaken = agents.some((a) => a.name === agentName(app.app_name));
  const headers = new Headers(baseHeaders);
  for (const [name, value] of Object.entries(PAGE_HEADERS))
    headers.set(name, value);
  const body = consentPage(locale, {
    client_name: description.clientName,
    redirect_host: description.redirectHost,
    redirect_is_loopback: description.redirectIsLoopback,
    handle,
    action: url.pathname + url.search,
    app_name: app.app_name,
    name:
      takenName !== null
        ? { value: takenName, taken: true }
        : { value: appNameTaken ? "" : agentName(app.app_name), taken: false },
    agents,
    limit,
  });
  return new Response(body, { headers });
}

/** The redirect of the page's first decision, or null if it made none. */
async function waitForEarlierRedirect(
  env: Env,
  consentHash: string,
): Promise<string | null> {
  for (
    let waited = 0;
    waited <= EARLIER_DECISION_WAIT_MS;
    waited += EARLIER_DECISION_STEP_MS
  ) {
    const earlier = await earlierDecision(env, consentHash);
    if (earlier.kind === "done") return earlier.redirect;
    if (earlier.kind === "none" && waited >= EARLIER_DECISION_NONE_WAIT_MS)
      return null;
    await delay(EARLIER_DECISION_STEP_MS);
  }
  return null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  if (found.length > 0)
    await recordConnectionApps(env, found).catch((error: unknown) => {
      logEvent("client_lookup_failed", { error_name: errorNameOf(error) });
    });
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}
