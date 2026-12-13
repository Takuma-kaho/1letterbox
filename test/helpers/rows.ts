// Rows for tests, with plain defaults. No real mail or account data.
import {
  AddressId,
  AgentId,
  CredentialId,
  MailId,
  UserId,
  newId,
} from "../../src/shared/ids";
import type { AddressRow } from "../../src/store/addresses";
import type { AgentRow } from "../../src/store/agents";
import type { MailRow } from "../../src/store/mails";
import type { CredentialRow } from "../../src/store/agent-credentials";
import type { UserRow } from "../../src/store/users";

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
    avatar: null,
    hidden_at: null,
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
    app_name: null,
    app_key: null,
    consent_hash: null,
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
    app_name: null,
    app_key: null,
    consent_hash: null,
    created_at: 1_000,
  };
}

export function userRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: newId(UserId),
    github_login: "Test-Owner",
    locale: "en",
    retention_days: 90,
    display_name: null,
    avatar: null,
    created_at: 1_000,
    ...overrides,
  };
}

export function addressRow(overrides: Partial<AddressRow> = {}): AddressRow {
  return {
    id: newId(AddressId),
    address: "test0addr1@agent.example.com",
    kind: "dedicated",
    status: "active",
    paused_at: null,
    paused_by: null,
    deleted_at: null,
    mail_connection_id: null,
    created_at: 1_000,
    ...overrides,
  };
}

export function mailRow(
  overrides: Partial<MailRow> & Pick<MailRow, "address_id">,
): MailRow {
  const id = newId(MailId);
  return {
    id,
    from_address: "news@example.net",
    sender_verified: true,
    subject: "Made-up subject",
    agent_text: "Made-up body.",
    raw_key: `usr_test/${id}/raw`,
    message_id: null,
    in_reply_to: null,
    references: null,
    reply_to_outgoing_id: null,
    kind: "notice",
    risk: [],
    status: "normal",
    quarantine_reason: null,
    hidden_from_agents: false,
    received_at: 1_000,
    delete_at: null,
    owner_read_at: null,
    ...overrides,
  };
}
