// The whole OAuth flow, as an agent like Muse runs it: register a client,
// send the user to the consent page, get a code, swap it for a token, and
// call /mcp with the token.
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AgentId, randomPart } from "../../src/shared/ids";
import { findAgent } from "../../src/store/agents";
import { insertCredential } from "../../src/store/agent-credentials";
import { oauthCredentialRow } from "../helpers/rows";
import {
  ORIGIN,
  addAgent,
  addSession,
  callTool,
  mcpRequest,
  rpcBody,
  toolContentOf,
  toolNamesOf,
  withAppDb,
} from "../helpers/app";

afterEach(() => {
  vi.restoreAllMocks();
});

const REDIRECT_URI = "https://client.example/callback";

function fetchApp(path: string, init: RequestInit = {}) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    redirect: "manual",
    ...init,
  });
}

/** A client name no other test uses, so its agents can be found by it. */
function uniqueName(base: string): string {
  return `${base} ${randomPart(8)}`;
}

async function registerClient(
  name: string,
  redirectUri = REDIRECT_URI,
): Promise<string> {
  const response = await fetchApp("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
    }),
  });
  return z.object({ client_id: z.string() }).parse(await response.json())
    .client_id;
}

async function pkce() {
  const verifier = randomPart(64);
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  const challenge = btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return { verifier, challenge };
}

function authorizePath(
  clientId: string,
  challenge: string,
  redirectUri = REDIRECT_URI,
): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "client-state",
    resource: `${ORIGIN}/mcp`,
  });
  return `/oauth/authorize?${params.toString()}`;
}

/** Open the consent page as the logged-in user. Returns the page and the cookies to send back. */
async function openConsent(
  clientId: string,
  challenge: string,
  session: string,
  redirectUri = REDIRECT_URI,
) {
  const response = await fetchApp(
    authorizePath(clientId, challenge, redirectUri),
    {
      headers: { Cookie: `__Host-session=${session}` },
    },
  );
  const body = await response.text();
  const handle = /name="handle" value="([^"]+)"/.exec(body)?.[1] ?? "";
  const action = (
    /<form method="post" action="([^"]+)"/.exec(body)?.[1] ?? ""
  ).replaceAll("&amp;", "&");
  const binding = response.headers.getSetCookie().map((c) => c.split(";")[0]);
  return {
    response,
    body,
    handle,
    action,
    cookies: [`__Host-session=${session}`, ...binding].join("; "),
  };
}

/** Send a decision from the consent page, to the address its form posts to. */
function decide(
  page: { handle: string; cookies: string; action: string },
  decision: "allow" | "deny",
  origin = ORIGIN,
  agent: string | null = "new",
  name?: string,
) {
  return fetchApp(page.action, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: page.cookies,
      Origin: origin,
    },
    body: new URLSearchParams({
      handle: page.handle,
      decision,
      ...(agent === null ? {} : { agent }),
      ...(name === undefined ? {} : { name }),
    }).toString(),
  });
}

/** The code the client gets back from an allowed decision. */
function codeOf(allowed: Response): string {
  return (
    new URL(allowed.headers.get("Location") ?? "").searchParams.get("code") ??
    ""
  );
}

/** The agents connected from an app, by the name it gave, newest first. */
function agentsOfApp(appName: string): Promise<AgentId[]> {
  return withAppDb((db) =>
    db
      .all(
        z.object({ agent_id: AgentId }),
        "SELECT agent_id FROM agent_credentials WHERE method = 'oauth' AND app_name = ? ORDER BY created_at DESC, id DESC",
        appName,
      )
      .map((row) => row.agent_id),
  );
}

async function tokenFor(
  clientId: string,
  code: string,
  verifier: string,
): Promise<string> {
  const response = await fetchApp("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${ORIGIN}/mcp`,
    }).toString(),
  });
  return z.object({ access_token: z.string() }).parse(await response.json())
    .access_token;
}

/**
 * Run the flow up to a token, and return what was made. The user picks a new
 * agent, or the given one. A client ID may be given, as every account of an
 * app with a URL client ID shares one.
 */
async function connect(
  name = uniqueName("Test Agent"),
  options: { agent?: string; clientId?: string; newName?: string } = {},
) {
  const clientId = options.clientId ?? (await registerClient(name));
  const { verifier, challenge } = await pkce();
  const session = await addSession();
  const consent = await openConsent(clientId, challenge, session);
  const allowed = await decide(
    consent,
    "allow",
    ORIGIN,
    options.agent ?? "new",
    options.newName,
  );
  const location = new URL(allowed.headers.get("Location") ?? "");
  const token = await tokenFor(clientId, codeOf(allowed), verifier);
  const [agentId] = await agentsOfApp(name);
  if (agentId === undefined) throw new Error("Expected an agent.");
  return { clientId, location, token, agentId, consent };
}

describe("OAuth discovery", () => {
  it("publishes the resource and the OAuth endpoints", async () => {
    const resource = await (
      await fetchApp("/.well-known/oauth-protected-resource/mcp")
    ).json();
    expect(resource).toMatchObject({
      resource: `${ORIGIN}/mcp`,
      authorization_servers: [ORIGIN],
    });
    const server = await (
      await fetchApp("/.well-known/oauth-authorization-server")
    ).json();
    expect(server).toMatchObject({
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      registration_endpoint: `${ORIGIN}/oauth/register`,
      client_id_metadata_document_supported: true,
    });
  });
});

describe("OAuth client ID metadata documents", () => {
  function mockClientDocument() {
    const name = uniqueName("URL Client");
    const clientId = `https://client.example/${randomPart(12)}.json`;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== clientId) throw new Error("Unexpected metadata URL");
      return Promise.resolve(
        Response.json({
          client_id: clientId,
          client_name: name,
          redirect_uris: [REDIRECT_URI],
          token_endpoint_auth_method: "none",
        }),
      );
    });
    return { name, clientId };
  }

  it("allows a URL client to use MCP after consent without dynamic registration", async () => {
    const { name, clientId } = mockClientDocument();
    const { consent, token } = await connect(name, { clientId });
    expect(consent.body).toContain(name);
    const permissions = toolContentOf(
      await callTool(token, "get_my_permissions"),
    );
    expect(permissions.structured).toMatchObject({ status: "ok" });
  });

  it("refuses a redirect URI missing from the client document", async () => {
    const { clientId } = mockClientDocument();
    const { challenge } = await pkce();
    const { response } = await openConsent(
      clientId,
      challenge,
      await addSession(),
      "https://client.example/other",
    );
    expect(response.status).toBe(400);
    expect(response.headers.has("Location")).toBe(false);
  });
});

describe("the consent page", () => {
  it("sends a browser without a login to /login, and back here after it", async () => {
    const clientId = await registerClient("Test Agent");
    const { challenge } = await pkce();
    const path = authorizePath(clientId, challenge);
    const response = await fetchApp(path);
    expect(response.headers.get("Location")).toBe(
      `/login?return=${encodeURIComponent(path)}`,
    );
  });

  it("shows the agent's name, where the tokens go, and two buttons, escaped and not frameable", async () => {
    const clientId = await registerClient('<b>Test "Agent"</b>');
    const { challenge } = await pkce();
    const { response, body, handle } = await openConsent(
      clientId,
      challenge,
      await addSession(),
    );
    expect(response.status).toBe(200);
    expect(body).toContain("&lt;b&gt;Test &quot;Agent&quot;&lt;/b&gt;");
    expect(body).toContain("client.example");
    expect(body).toContain('value="allow"');
    expect(body).toContain('value="deny"');
    // Enter in the name field must not send Deny, the first visible button.
    expect(body.indexOf('<button type="submit" disabled hidden')).toBeLessThan(
      body.indexOf('value="deny"'),
    );
    expect(handle).not.toBe("");
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
  });

  // Browsers send `Origin: null` on a form post from a no-referrer page, and
  // the decision checks the Origin.
  it("lets the browser send its origin with the decision", async () => {
    const clientId = await registerClient("Test Agent");
    const { challenge } = await pkce();
    const { response } = await openConsent(
      clientId,
      challenge,
      await addSession(),
    );
    expect(response.headers.get("Referrer-Policy")).toBe("same-origin");
  });

  it("shows an error page for a broken request", async () => {
    const response = await fetchApp("/oauth/authorize?client_id=nobody", {
      headers: { Cookie: `__Host-session=${await addSession()}` },
    });
    expect(response.status).toBe(400);
  });
});

describe("allowing an agent", () => {
  it("creates the agent with the client's name and the default settings, and the agent can call tools", async () => {
    const name = uniqueName("Test Agent");
    const { location, token, agentId } = await connect(name);
    expect(location.origin + location.pathname).toBe(REDIRECT_URI);
    expect(location.searchParams.get("state")).toBe("client-state");

    const agent = await withAppDb((db) =>
      agentId === undefined ? null : findAgent(db, agentId),
    );
    expect(agent).toMatchObject({
      name,
      status: "active",
      links: "verified_only",
      auth_mails: "hidden",
      send_attachment: "within_range",
    });

    const names = toolNamesOf(
      await rpcBody(await mcpRequest("tools/list", {}, token)),
    );
    expect(names).toContain("list_my_logs");
  });

  it("names the new agent as typed on the page", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const typed = uniqueName("Work");
    await decide(consent, "allow", ORIGIN, "new", typed);
    const [agentId] = await agentsOfApp(name);
    const agent = await withAppDb((db) =>
      agentId === undefined ? null : findAgent(db, agentId),
    );
    expect(agent?.name).toBe(typed);
  });

  it("keeps two accounts of one app on two agents, and reconnecting one leaves the other working", async () => {
    // One client ID for both accounts, as with a URL client ID.
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const work = await connect(name, {
      clientId,
      newName: uniqueName("Work"),
    });
    const home = await connect(name, {
      clientId,
      newName: uniqueName("Home"),
    });
    expect(home.agentId).not.toBe(work.agentId);

    // The second time, the first agent is offered, and nothing is picked.
    expect(home.consent.body).toContain(`name="agent" value="${work.agentId}"`);
    expect(home.consent.body).not.toContain("required checked");

    const again = await connect(name, { clientId, agent: work.agentId });
    expect(again.agentId).toBe(work.agentId);
    expect((await mcpRequest("tools/list", {}, again.token)).status).toBe(200);
    expect((await mcpRequest("tools/list", {}, work.token)).status).toBe(401);
    expect((await mcpRequest("tools/list", {}, home.token)).status).toBe(200);
  });

  it("puts a new agent first for a new app, with the other agents folded", async () => {
    await addAgent();
    const redirectUri = `https://${randomPart(8).toLowerCase()}.example/cb`;
    const clientId = await registerClient(uniqueName("New app"), redirectUri);
    const { challenge } = await pkce();
    const { body } = await openConsent(
      clientId,
      challenge,
      await addSession(),
      redirectUri,
    );
    expect(body).toContain('<details class="other-agents">');
    expect(body).toContain('name="agent" value="new" required checked');
  });

  it("finds the app of a connection made before apps were recorded", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const { agent } = await addAgent();
    const older = oauthCredentialRow(agent.id, clientId);
    await withAppDb((db) => insertCredential(db, older));

    const { challenge } = await pkce();
    const { body } = await openConsent(
      await registerClient(name),
      challenge,
      await addSession(),
    );
    const sameApp = body.slice(0, body.indexOf('class="other-agents"'));
    expect(sameApp).toContain(`value="${agent.id}"`);
    expect(await agentsOfApp(name)).toEqual([agent.id]);
  });

  it("asks for another name when a new agent's name is taken, and keeps the page usable", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    await connect(name, { clientId });

    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    // The app's name is taken, so the field starts empty with an example.
    expect(consent.body).toContain('name="name" maxlength="50" value=""');

    const taken = await decide(consent, "allow", ORIGIN, "new", name);
    expect(taken.status).toBe(200);
    const page = await taken.text();
    expect(page).toContain(`value="${name}"`);
    expect(page).toContain('name="agent" value="new" required checked');
    expect(page).toContain('role="alert"');

    const renamed = await decide(
      consent,
      "allow",
      ORIGIN,
      "new",
      uniqueName("Work"),
    );
    expect(renamed.status).toBe(302);
    expect(await agentsOfApp(name)).toHaveLength(2);
  });

  it("makes one agent when the decision is sent twice at once", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const responses = await Promise.all([
      decide(consent, "allow"),
      decide(consent, "allow"),
    ]);
    // The browser shows the last response, so both must go back to the app.
    expect(responses.map((r) => r.status)).toEqual([302, 302]);
    expect(await agentsOfApp(name)).toHaveLength(1);
  });

  it("cuts off the old connection only when the app uses its new tokens", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const first = await connect(name, { clientId });

    const { verifier, challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const allowed = await decide(consent, "allow", ORIGIN, first.agentId);
    expect(allowed.status).toBe(302);
    expect((await mcpRequest("tools/list", {}, first.token)).status).toBe(200);

    const token = await tokenFor(clientId, codeOf(allowed), verifier);
    expect((await mcpRequest("tools/list", {}, first.token)).status).toBe(200);
    expect((await mcpRequest("tools/list", {}, token)).status).toBe(200);
    expect((await mcpRequest("tools/list", {}, first.token)).status).toBe(401);
  });

  it("keeps the old connection when storing the new tokens fails", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const first = await connect(name, { clientId });

    const { verifier, challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const allowed = await decide(consent, "allow", ORIGIN, first.agentId);
    const put = env.OAUTH_KV.put.bind(env.OAUTH_KV);
    vi.spyOn(env.OAUTH_KV, "put").mockImplementation((key, ...rest) =>
      key.startsWith("token:")
        ? Promise.reject(new Error("KV is down"))
        : put(key, ...rest),
    );
    await expect(
      tokenFor(clientId, codeOf(allowed), verifier),
    ).rejects.toThrow();
    vi.restoreAllMocks();

    expect((await mcpRequest("tools/list", {}, first.token)).status).toBe(200);
  });

  it("gives no tokens for a reconnect that a later one replaced", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const first = await connect(name, { clientId });
    const earlier = await pkce();
    const earlierPage = await openConsent(
      clientId,
      earlier.challenge,
      await addSession(),
    );
    const earlierAllowed = await decide(
      earlierPage,
      "allow",
      ORIGIN,
      first.agentId,
    );
    const later = await connect(name, { clientId, agent: first.agentId });
    expect((await mcpRequest("tools/list", {}, later.token)).status).toBe(200);

    const response = await fetchApp("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: codeOf(earlierAllowed),
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: earlier.verifier,
        resource: `${ORIGIN}/mcp`,
      }).toString(),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("does not show the agents again without a current login", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const first = await connect(name, { clientId });
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const response = await decide(
      { ...consent, cookies: "__Host-session=not-a-login" },
      "allow",
      ORIGIN,
      "new",
      name,
    );
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain(first.agentId);
  });

  it("keeps the old connection when the new one cannot get its tokens", async () => {
    const name = uniqueName("Muse");
    const clientId = await registerClient(name);
    const first = await connect(name, { clientId });

    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const put = env.OAUTH_KV.put.bind(env.OAUTH_KV);
    vi.spyOn(env.OAUTH_KV, "put").mockImplementation((key, ...rest) =>
      key.startsWith("grant:")
        ? Promise.reject(new Error("KV is down"))
        : put(key, ...rest),
    );
    const failed = await decide(consent, "allow", ORIGIN, first.agentId);
    vi.restoreAllMocks();

    expect(failed.status).toBe(400);
    expect((await mcpRequest("tools/list", {}, first.token)).status).toBe(200);
  });

  it("refuses a decision with nothing picked", async () => {
    const clientId = await registerClient(uniqueName("Muse"));
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const response = await decide(consent, "allow", ORIGIN, null);
    expect(response.status).toBe(400);
  });

  it("refuses a pick that is not an agent ID", async () => {
    const clientId = await registerClient("Muse");
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const response = await decide(consent, "allow", ORIGIN, "<script>");
    expect(response.status).toBe(400);
  });

  it("stops working at once when the agent is revoked", async () => {
    const { token, agentId } = await connect();
    await withAppDb((db) => {
      db.run(
        "UPDATE agents SET status = 'revoked', revoked_at = 1 WHERE id = ?",
        agentId,
      );
    });
    expect((await mcpRequest("tools/list", {}, token)).status).toBe(401);
  });
});

describe("the decision", () => {
  it("sends access_denied back to the client when the user denies, and makes no agent", async () => {
    const name = uniqueName("Test Agent");
    const clientId = await registerClient(name);
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const denied = await decide(consent, "deny");
    const location = new URL(denied.headers.get("Location") ?? "");
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(await agentsOfApp(name)).toEqual([]);
  });

  it("is refused from another site, without a login, or without the page's cookie", async () => {
    const name = uniqueName("Test Agent");
    const clientId = await registerClient(name);
    const { challenge } = await pkce();
    const session = await addSession();
    const consent = await openConsent(clientId, challenge, session);
    expect(
      (await decide(consent, "allow", "https://evil.example")).status,
    ).toBe(403);
    const withoutLogin = consent.cookies.replace(
      `__Host-session=${session}; `,
      "",
    );
    expect(
      (await decide({ ...consent, cookies: withoutLogin }, "allow")).status,
    ).toBe(403);
    const withoutBinding = `__Host-session=${session}`;
    expect(
      (await decide({ ...consent, cookies: withoutBinding }, "allow")).status,
    ).toBe(400);
    expect(await agentsOfApp(name)).toEqual([]);
  });

  it("decides once for one page: sent again, it goes back to the app the same way, with a different pick ignored", async () => {
    const name = uniqueName("Test Agent");
    const clientId = await registerClient(name);
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const first = await decide(consent, "allow");
    const again = await decide(
      consent,
      "allow",
      ORIGIN,
      "new",
      uniqueName("Other"),
    );
    expect(first.status).toBe(302);
    expect(again.status).toBe(302);
    expect(again.headers.get("Location")).toBe(first.headers.get("Location"));
    expect(await agentsOfApp(name)).toHaveLength(1);
  });
});

describe("a decision sent again", () => {
  it("goes back to the app only for the same login", async () => {
    const clientId = await registerClient(uniqueName("Test Agent"));
    const { challenge } = await pkce();
    const session = await addSession();
    const consent = await openConsent(clientId, challenge, session);
    expect((await decide(consent, "allow")).status).toBe(302);
    const otherLogin = consent.cookies.replace(session, await addSession());
    const again = await decide(
      { ...consent, cookies: otherLogin },
      "allow",
      ORIGIN,
      "new",
      uniqueName("Other"),
    );
    expect(again.status).toBe(400);
  });
});

describe("keys", () => {
  it("still work for agents that cannot use OAuth", async () => {
    const { key } = await addAgent();
    expect((await mcpRequest("tools/list", {}, key)).status).toBe(200);
  });
});
