// Connect an agent over OAuth, when the logged-in user allows it on the
// consent page. Each time the user allows, they pick the agent: a new one,
// named on the page, or an existing one to reconnect. The connection is that
// one allowance: its tokens carry the ID of its credential row, so one app
// can hold the agents of several of its accounts, one each.
// Reconnecting keeps the agent's addresses and settings, and its old OAuth
// connections stop working. Only the logged-in user picks, so no agent can
// take over another by itself.
// New agents start with the narrowest settings, except that they may read
// personal mail.
// See docs/04_design/01_external/07_security.md「4-2. エージェント」 and
// docs/04_design/02_internal/02_external_interface.md「3-1. つなぎ方」
import type { Clock } from "../shared/clock";
import { grantPersonalAddressesToNewAgent } from "./connected-view-rules";
import {
  DEFAULT_DAILY_SEND_LIMIT,
  DEFAULT_SEND_ATTACHMENT,
} from "../shared/config";
import { sha256Hex } from "../shared/crypto";
import {
  AgentId,
  AuditLogId,
  CredentialId,
  newId,
  type AgentId as AgentIdType,
  type CredentialId as CredentialIdType,
} from "../shared/ids";
import { findAgent, insertAgent, listAgents } from "../store/agents";
import {
  deleteOauthCredentialsByAgent,
  insertCredential,
  listCredentialsWithoutApp,
  oauthAppOf,
  setCredentialApp,
} from "../store/agent-credentials";
import { insertAuditLog } from "../store/audit-logs";
import { getDataStore } from "../store/data-store";
import type { Db } from "../store/db";
import { findSessionByTokenHash } from "../store/sessions";
import type { OAuthApp } from "./oauth-app";

/** Agent names are 1 to 50 characters, as on the register form of the home screen. */
const NAME_MAX = 50;

export type ConnectInput = {
  session_token: string;
  /** The app of the client being allowed. */
  app: OAuthApp;
  /** A new agent with the name typed on the page, or an existing agent. */
  agent:
    { kind: "new"; name: string } | { kind: "existing"; agent_id: AgentIdType };
};
export type ConnectOutcome =
  | { kind: "ok"; agent_id: AgentIdType; credential_id: CredentialIdType }
  | { kind: "unauthorized" }
  /** The picked agent does not exist or was revoked. */
  | { kind: "invalid" };

/** An agent the consent page offers to reconnect. */
export type ReconnectChoice = {
  agent_id: AgentIdType;
  name: string;
  suspended: boolean;
  /** Its newest OAuth connection came from the app being allowed. */
  same_app: boolean;
};

/** The agents that can be reconnected: every one not revoked, newest first. */
export function reconnectChoices(
  env: Env,
  appKey: string,
): Promise<ReconnectChoice[]> {
  return getDataStore(env).reconnectChoices(appKey);
}

/** reconnectChoices, inside the data store. */
export function reconnectChoicesInStore(
  deps: { db: Db },
  appKey: string,
): ReconnectChoice[] {
  return listAgents(deps.db)
    .filter((a) => a.status !== "revoked")
    .map((a) => ({
      agent_id: a.id,
      name: a.name,
      suspended: a.status === "suspended",
      same_app: oauthAppOf(deps.db, a.id)?.app_key === appKey,
    }));
}

/** OAuth connections made before apps were recorded, by client ID. */
export function connectionsWithoutApp(
  env: Env,
): Promise<{ id: CredentialIdType; oauth_client_id: string }[]> {
  return getDataStore(env).connectionsWithoutApp();
}

/** connectionsWithoutApp, inside the data store. */
export function connectionsWithoutAppInStore(deps: {
  db: Db;
}): { id: CredentialIdType; oauth_client_id: string }[] {
  return listCredentialsWithoutApp(deps.db);
}

/** Record the apps of older OAuth connections, found from their clients. */
export function recordConnectionApps(
  env: Env,
  apps: readonly { id: CredentialIdType; app: OAuthApp }[],
): Promise<void> {
  return getDataStore(env).recordConnectionApps(apps);
}

/** recordConnectionApps, inside the data store. */
export function recordConnectionAppsInStore(
  deps: { db: Db },
  apps: readonly { id: CredentialIdType; app: OAuthApp }[],
): void {
  deps.db.transaction(() => {
    for (const { id, app } of apps) setCredentialApp(deps.db, id, app);
  });
}

/** Record that the user allowed an OAuth client. Runs inside the data store. */
export function connectOAuthAgent(
  env: Env,
  input: ConnectInput,
): Promise<ConnectOutcome> {
  return getDataStore(env).connectAgent(input);
}

/** connectOAuthAgent, inside the data store. */
export async function connectAgentInStore(
  deps: { db: Db; clock: Clock },
  input: ConnectInput,
): Promise<ConnectOutcome> {
  const tokenHash = await sha256Hex(input.session_token);
  const now = deps.clock.now();
  return deps.db.transaction((): ConnectOutcome => {
    // The page checked the login when it was shown. It is checked again here,
    // because the decision comes in a later request.
    const session = findSessionByTokenHash(deps.db, tokenHash);
    if (session === null || session.expires_at <= now)
      return { kind: "unauthorized" };

    if (input.agent.kind === "existing")
      return reconnect(deps.db, now, input.app, input.agent.agent_id);

    const agentId = newId(AgentId);
    insertAgent(deps.db, {
      id: agentId,
      name: agentName(
        input.agent.name.trim() === "" ? input.app.app_name : input.agent.name,
      ),
      status: "active",
      suspended_reason: null,
      links: "verified_only",
      auth_mails: "hidden",
      daily_send_limit: DEFAULT_DAILY_SEND_LIMIT,
      send_attachment: DEFAULT_SEND_ATTACHMENT,
      last_used_at: null,
      created_at: now,
      revoked_at: null,
    });
    const credentialId = insertOauthCredential(
      deps.db,
      now,
      agentId,
      input.app,
    );
    grantPersonalAddressesToNewAgent(deps.db, agentId, now);
    insertAuditLog(deps.db, {
      id: newId(AuditLogId),
      at: now,
      actor: "user",
      agent_id: agentId,
      action: "setting_changed",
      operation: null,
      result: "agent_connected",
      target_id: agentId,
    });
    return { kind: "ok", agent_id: agentId, credential_id: credentialId };
  });
}

/**
 * Give the new connection to an existing agent. The agent's other OAuth
 * connections are cut off; other agents of the same app keep theirs. A
 * suspended agent stays suspended until the user resumes it.
 */
function reconnect(
  db: Db,
  now: number,
  app: OAuthApp,
  agentId: AgentIdType,
): ConnectOutcome {
  const agent = findAgent(db, agentId);
  if (agent === null || agent.status === "revoked") return { kind: "invalid" };
  deleteOauthCredentialsByAgent(db, agentId);
  const credentialId = insertOauthCredential(db, now, agentId, app);
  insertAuditLog(db, {
    id: newId(AuditLogId),
    at: now,
    actor: "user",
    agent_id: agentId,
    action: "setting_changed",
    operation: null,
    result: "agent_reconnected",
    target_id: agentId,
  });
  return { kind: "ok", agent_id: agentId, credential_id: credentialId };
}

function insertOauthCredential(
  db: Db,
  now: number,
  agentId: AgentIdType,
  app: OAuthApp,
): CredentialIdType {
  const id = newId(CredentialId);
  insertCredential(db, {
    id,
    agent_id: agentId,
    method: "oauth",
    key_hash: null,
    oauth_client_id: null,
    app_name: app.app_name,
    app_key: app.app_key,
    created_at: now,
  });
  return id;
}

/** A name trimmed to the agent name limit. A blank name becomes "Agent". */
export function agentName(name: string): string {
  const trimmed = name.trim();
  return trimmed === ""
    ? "Agent"
    : Array.from(trimmed).slice(0, NAME_MAX).join("");
}
