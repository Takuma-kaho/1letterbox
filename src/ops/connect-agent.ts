// Connect an agent over OAuth, when the logged-in user allows it on the
// consent page. This is how an agent is registered until the home screen
// exists (stage 5): the agent is created with the name its client gave, which
// the user saw on the consent page. A client that is allowed again keeps its
// agent, unless that agent was revoked.
// New agents start with the narrowest settings, except that they may read
// personal mail.
// See docs/04_design/01_external/07_security.md「4-2. エージェント」 and
// docs/04_design/02_internal/02_external_interface.md「3-1. つなぎ方」
import type { Clock } from "../shared/clock";
import { grantPersonalAddressesToNewAgent } from "./connected-view-rules";
import { DEFAULT_DAILY_SEND_LIMIT } from "../shared/config";
import { sha256Hex } from "../shared/crypto";
import {
  AgentId,
  AuditLogId,
  CredentialId,
  newId,
  type AgentId as AgentIdType,
} from "../shared/ids";
import { findAgent, insertAgent } from "../store/agents";
import {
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
};
export type ConnectOutcome =
  { kind: "ok"; agent_id: AgentIdType } | { kind: "unauthorized" };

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
      send_attachment: "always",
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

/** The client's name, trimmed to the agent name limit. A blank name becomes "Agent". */
export function agentName(clientName: string): string {
  const trimmed = clientName.trim();
  return trimmed === ""
    ? "Agent"
    : Array.from(trimmed).slice(0, NAME_MAX).join("");
}
