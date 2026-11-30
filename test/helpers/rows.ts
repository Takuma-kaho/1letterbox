// Rows for tests, with plain defaults. No real mail or account data.
import { AgentId, CredentialId, newId } from "../../src/shared/ids";
import type { AgentRow } from "../../src/store/agents";
import type { CredentialRow } from "../../src/store/agent-credentials";

export function agentRow(overrides: Partial<AgentRow> = {}): AgentRow {
  return {
    id: newId(AgentId),
    name: "Test agent",
    status: "active",
    suspended_reason: null,
    links: "verified_only",
    auth_mails: "hidden",
    daily_send_limit: 20,
    send_attachment: "always",
    last_used_at: null,
    created_at: 1_000,
    revoked_at: null,
    ...overrides,
  };
}

export function keyCredentialRow(
  agentId: AgentId,
  keyHash: string,
): CredentialRow {
  return {
    id: newId(CredentialId),
    agent_id: agentId,
    method: "key",
    key_hash: keyHash,
    oauth_client_id: null,
    created_at: 1_000,
  };
}

export function oauthCredentialRow(
  agentId: AgentId,
  clientId: string,
): CredentialRow {
  return {
    id: newId(CredentialId),
    agent_id: agentId,
    method: "oauth",
    key_hash: null,
    oauth_client_id: clientId,
    created_at: 1_000,
  };
}
