// Connect an agent over OAuth, when the logged-in user allows it on the
// consent page. The agent is created with the name its client gave, which
// the user saw on the consent page. A client that is allowed again keeps its
// agent, unless that agent was revoked.
// The user may instead pick an existing agent to reconnect (an app that lost
// its token or was set up again comes back as a new client). The new client
// then belongs to that agent, whose addresses and settings stay, and the
// agent's old OAuth connections stop working. Only the logged-in user picks,
// so no agent can take over another by itself.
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
} from "../shared/ids";
import { findAgent, insertAgent, listAgents } from "../store/agents";
import {
  deleteCredentialsByOauthClientId,
  deleteOauthCredentialsByAgent,
  findCredentialByOauthClientId,
  insertCredential,
} from "../store/agent-credentials";
import { insertAuditLog } from "../store/audit-logs";
import { getDataStore } from "../store/data-store";
import type { Db } from "../store/db";
import { findSessionByTokenHash } from "../store/sessions";

/** Agent names are 1 to 50 characters, as on the register form of the home screen. */
const NAME_MAX = 50;

export type ConnectInput = {
  session_token: string;
  client_id: string;
  client_name: string;
  /** The existing agent the user picked to reconnect, or absent for a new one. */
  reconnect_agent_id?: AgentIdType;
};
export type ConnectOutcome =
  | { kind: "ok"; agent_id: AgentIdType }
  | { kind: "unauthorized" }
  /** The picked agent does not exist or was revoked. */
  | { kind: "invalid" };

/** An agent the consent page offers to reconnect. */
export type ReconnectChoice = {
  agent_id: AgentIdType;
  name: string;
  suspended: boolean;
};

/** The agents that can be reconnected: every one not revoked, newest first. */
export function reconnectChoices(env: Env): Promise<ReconnectChoice[]> {
  return getDataStore(env).reconnectChoices();
}

/** reconnectChoices, inside the data store. */
export function reconnectChoicesInStore(deps: { db: Db }): ReconnectChoice[] {
  return listAgents(deps.db)
    .filter((a) => a.status !== "revoked")
    .map((a) => ({
      agent_id: a.id,
      name: a.name,
      suspended: a.status === "suspended",
    }));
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

    if (input.reconnect_agent_id !== undefined)
      return reconnect(deps.db, now, input.client_id, input.reconnect_agent_id);

    const existing = findCredentialByOauthClientId(deps.db, input.client_id);
    const existingAgent =
      existing === null ? null : findAgent(deps.db, existing.agent_id);
    if (existingAgent !== null && existingAgent.status !== "revoked")
      return { kind: "ok", agent_id: existingAgent.id };

    const agentId = newId(AgentId);
    insertAgent(deps.db, {
      id: agentId,
      name: agentName(input.client_name),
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
    insertCredential(deps.db, {
      id: newId(CredentialId),
      agent_id: agentId,
      method: "oauth",
      key_hash: null,
      oauth_client_id: input.client_id,
      created_at: now,
    });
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
    return { kind: "ok", agent_id: agentId };
  });
}

/**
 * Give the client to an existing agent. The agent's other OAuth clients are
 * cut off, and the client leaves any agent it had. A suspended agent stays
 * suspended until the user resumes it.
 */
function reconnect(
  db: Db,
  now: number,
  clientId: string,
  agentId: AgentIdType,
): ConnectOutcome {
  const agent = findAgent(db, agentId);
  if (agent === null || agent.status === "revoked") return { kind: "invalid" };
  deleteOauthCredentialsByAgent(db, agentId);
  deleteCredentialsByOauthClientId(db, clientId);
  insertCredential(db, {
    id: newId(CredentialId),
    agent_id: agentId,
    method: "oauth",
    key_hash: null,
    oauth_client_id: clientId,
    created_at: now,
  });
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
  return { kind: "ok", agent_id: agentId };
}

/** The client's name, trimmed to the agent name limit. A blank name becomes "Agent". */
export function agentName(clientName: string): string {
  const trimmed = clientName.trim();
  return trimmed === ""
    ? "Agent"
    : Array.from(trimmed).slice(0, NAME_MAX).join("");
}
