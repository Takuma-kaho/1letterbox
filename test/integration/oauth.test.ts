// The whole OAuth flow, as an agent like Muse runs it: register a client,
// send the user to the consent page, get a code, swap it for a token, and
// call /mcp with the token.
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { randomPart } from "../../src/shared/ids";
import { findAgent } from "../../src/store/agents";
import { findCredentialByOauthClientId } from "../../src/store/agent-credentials";
import {
  ORIGIN,
  addAgent,
  addSession,
  mcpRequest,
  rpcBody,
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

async function registerClient(name: string): Promise<string> {
  const response = await fetchApp("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [REDIRECT_URI],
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

function authorizePath(clientId: string, challenge: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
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
) {
  const response = await fetchApp(authorizePath(clientId, challenge), {
    headers: { Cookie: `__Host-session=${session}` },
  });
  const body = await response.text();
  const handle = /name="handle" value="([^"]+)"/.exec(body)?.[1] ?? "";
  const binding = response.headers.getSetCookie().map((c) => c.split(";")[0]);
  return {
    response,
    body,
    handle,
    cookies: [`__Host-session=${session}`, ...binding].join("; "),
  };
}

function decide(
  handle: string,
  cookies: string,
  decision: "allow" | "deny",
  origin = ORIGIN,
  agent?: string,
) {
  return fetchApp("/oauth/authorize", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookies,
      Origin: origin,
    },
    body: new URLSearchParams({
      handle,
      decision,
      ...(agent === undefined ? {} : { agent }),
    }).toString(),
  });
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

/** Run the flow up to a token, and return what was made. */
async function connect(name = "Test Agent") {
  const clientId = await registerClient(name);
  const { verifier, challenge } = await pkce();
  const session = await addSession();
  const consent = await openConsent(clientId, challenge, session);
  const allowed = await decide(consent.handle, consent.cookies, "allow");
  const location = new URL(allowed.headers.get("Location") ?? "");
  const token = await tokenFor(
    clientId,
    location.searchParams.get("code") ?? "",
    verifier,
  );
  return { clientId, location, token };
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
    });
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
    const { clientId, location, token } = await connect();
    expect(location.origin + location.pathname).toBe(REDIRECT_URI);
    expect(location.searchParams.get("state")).toBe("client-state");

    const agent = await withAppDb((db) => {
      const credential = findCredentialByOauthClientId(db, clientId);
      return credential === null ? null : findAgent(db, credential.agent_id);
    });
    expect(agent).toMatchObject({
      name: "Test Agent",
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

  it("keeps the same agent when the same client is allowed again", async () => {
    const clientId = await registerClient("Test Agent");
    const session = await addSession();
    for (let i = 0; i < 2; i++) {
      const { challenge } = await pkce();
      const consent = await openConsent(clientId, challenge, session);
      await decide(consent.handle, consent.cookies, "allow");
    }
    const count = await withAppDb(
      (db) =>
        db.all(
          z.object({ n: z.number() }),
          "SELECT COUNT(*) AS n FROM agent_credentials WHERE oauth_client_id = ?",
          clientId,
        )[0]?.n,
    );
    expect(count).toBe(1);
  });

  it("reconnects a new client to the agent the user picks, and cuts off the old one", async () => {
    const first = await connect("Muse");
    const agentId = await withAppDb(
      (db) => findCredentialByOauthClientId(db, first.clientId)?.agent_id,
    );
    if (agentId === undefined) throw new Error("Expected an agent.");
    const countAgents = () =>
      withAppDb(
        (db) =>
          db.all(
            z.object({ n: z.number() }),
            "SELECT COUNT(*) AS n FROM agents",
          )[0]?.n,
      );
    const before = await countAgents();

    // The app was set up again: a new client, the same agent.
    const clientId = await registerClient("Muse");
    const { verifier, challenge } = await pkce();
    const session = await addSession();
    const consent = await openConsent(clientId, challenge, session);
    expect(consent.body).toContain(`name="agent" value="${agentId}"`);
    expect(consent.body).toContain('name="agent" value="new" checked');
    const allowed = await decide(
      consent.handle,
      consent.cookies,
      "allow",
      ORIGIN,
      agentId,
    );
    const token = await tokenFor(
      clientId,
      new URL(allowed.headers.get("Location") ?? "").searchParams.get("code") ??
        "",
      verifier,
    );

    const fresh = await withAppDb(
      (db) => findCredentialByOauthClientId(db, clientId)?.agent_id,
    );
    expect(fresh).toBe(agentId);
    expect(await countAgents()).toBe(before);
    expect((await mcpRequest("tools/list", {}, token)).status).toBe(200);
    expect((await mcpRequest("tools/list", {}, first.token)).status).toBe(401);
  });

  it("refuses a pick that is not an agent ID", async () => {
    const clientId = await registerClient("Muse");
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const response = await decide(
      consent.handle,
      consent.cookies,
      "allow",
      ORIGIN,
      "<script>",
    );
    expect(response.status).toBe(400);
  });

  it("stops working at once when the agent is revoked", async () => {
    const { clientId, token } = await connect();
    await withAppDb((db) => {
      const credential = findCredentialByOauthClientId(db, clientId);
      db.run(
        "UPDATE agents SET status = 'revoked', revoked_at = 1 WHERE id = ?",
        credential?.agent_id ?? "",
      );
    });
    expect((await mcpRequest("tools/list", {}, token)).status).toBe(401);
  });
});

describe("the decision", () => {
  it("sends access_denied back to the client when the user denies, and makes no agent", async () => {
    const clientId = await registerClient("Test Agent");
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    const denied = await decide(consent.handle, consent.cookies, "deny");
    const location = new URL(denied.headers.get("Location") ?? "");
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(
      await withAppDb((db) => findCredentialByOauthClientId(db, clientId)),
    ).toBeNull();
  });

  it("is refused from another site, without a login, or without the page's cookie", async () => {
    const clientId = await registerClient("Test Agent");
    const { challenge } = await pkce();
    const session = await addSession();
    const consent = await openConsent(clientId, challenge, session);
    expect(
      (
        await decide(
          consent.handle,
          consent.cookies,
          "allow",
          "https://evil.example",
        )
      ).status,
    ).toBe(403);
    const withoutLogin = consent.cookies.replace(
      `__Host-session=${session}; `,
      "",
    );
    expect((await decide(consent.handle, withoutLogin, "allow")).status).toBe(
      403,
    );
    const withoutBinding = `__Host-session=${session}`;
    expect((await decide(consent.handle, withoutBinding, "allow")).status).toBe(
      400,
    );
    expect(
      await withAppDb((db) => findCredentialByOauthClientId(db, clientId)),
    ).toBeNull();
  });

  it("works only once for one page", async () => {
    const clientId = await registerClient("Test Agent");
    const { challenge } = await pkce();
    const consent = await openConsent(clientId, challenge, await addSession());
    expect(
      (await decide(consent.handle, consent.cookies, "allow")).status,
    ).toBe(302);
    expect(
      (await decide(consent.handle, consent.cookies, "allow")).status,
    ).toBe(400);
  });
});

describe("keys", () => {
  it("still work for agents that cannot use OAuth", async () => {
    const { key } = await addAgent();
    expect((await mcpRequest("tools/list", {}, key)).status).toBe(200);
  });
});
