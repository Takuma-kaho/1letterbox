// The agents table: agents and their settings.
// See docs/04_design/02_internal/01_data_structure.md「3-4. `agents`」
import { z } from "zod";
import {
  AGENT_STATUSES,
  AUTH_MAIL_MODES,
  LINK_MODES,
  SEND_ATTACHMENT_MODES,
  SUSPENDED_REASONS,
} from "../shared/codes";
import type {
  AuthMailMode,
  LinkMode,
  SendAttachmentMode,
  SuspendedReason,
} from "../shared/codes";
import { AgentId } from "../shared/ids";
import type { Db } from "./db";

export const AgentRow = z.object({
  id: AgentId,
  name: z.string(),
  status: z.enum(AGENT_STATUSES),
  suspended_reason: z.enum(SUSPENDED_REASONS).nullable(),
  links: z.enum(LINK_MODES),
  auth_mails: z.enum(AUTH_MAIL_MODES),
  daily_send_limit: z.number().int(),
  send_attachment: z.enum(SEND_ATTACHMENT_MODES),
  last_used_at: z.number().int().nullable(),
  created_at: z.number().int(),
  revoked_at: z.number().int().nullable(),
  avatar: z.string().nullable(),
  /** When the user took the revoked agent off the home list, or null. */
  hidden_at: z.number().int().nullable(),
});
export type AgentRow = z.infer<typeof AgentRow>;

export type NewAgentRow = Omit<AgentRow, "avatar" | "hidden_at"> & {
  avatar?: string | null;
};

export function insertAgent(db: Db, row: NewAgentRow): void {
  db.run(
    `INSERT INTO agents (id, name, status, suspended_reason, links, auth_mails, daily_send_limit,
      send_attachment, last_used_at, created_at, revoked_at, avatar) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.name,
    row.status,
    row.suspended_reason,
    row.links,
    row.auth_mails,
    row.daily_send_limit,
    row.send_attachment,
    row.last_used_at,
    row.created_at,
    row.revoked_at,
    row.avatar ?? null,
  );
}

export function findAgent(db: Db, id: AgentId): AgentRow | null {
  return db.first(AgentRow, "SELECT * FROM agents WHERE id = ?", id);
}

export function listAgents(db: Db): AgentRow[] {
  return db.all(
    AgentRow,
    "SELECT * FROM agents ORDER BY created_at DESC, id DESC",
  );
}

export function renameAgent(db: Db, id: AgentId, name: string): boolean {
  return db.run("UPDATE agents SET name = ? WHERE id = ?", name, id) > 0;
}

export function setAgentAvatar(
  db: Db,
  id: AgentId,
  avatar: string | null,
): boolean {
  return db.run("UPDATE agents SET avatar = ? WHERE id = ?", avatar, id) > 0;
}

/** Resume a suspended agent. Active and revoked agents are unchanged. */
export function resumeAgent(db: Db, id: AgentId): boolean {
  return (
    db.run(
      "UPDATE agents SET status = 'active', suspended_reason = NULL WHERE id = ? AND status = 'suspended'",
      id,
    ) > 0
  );
}

/**
 * Take a revoked agent off the home list, or put it back (at = null). Only a
 * revoked agent can be hidden. Its name stays for the history. Returns whether
 * it changed.
 */
export function setAgentHidden(
  db: Db,
  id: AgentId,
  at: number | null,
): boolean {
  return (
    db.run(
      "UPDATE agents SET hidden_at = ? WHERE id = ? AND status = 'revoked'",
      at,
      id,
    ) > 0
  );
}

/** Revoke an agent permanently. Returns whether it changed. */
export function revokeAgent(db: Db, id: AgentId, at: number): boolean {
  return (
    db.run(
      "UPDATE agents SET status = 'revoked', suspended_reason = NULL, revoked_at = ? WHERE id = ? AND status != 'revoked'",
      at,
      id,
    ) > 0
  );
}

export function setAgentAuthMails(
  db: Db,
  id: AgentId,
  mode: AuthMailMode,
): void {
  db.run("UPDATE agents SET auth_mails = ? WHERE id = ?", mode, id);
}

export function setAgentLinks(db: Db, id: AgentId, mode: LinkMode): void {
  db.run("UPDATE agents SET links = ? WHERE id = ?", mode, id);
}

export function setAgentDailySendLimit(
  db: Db,
  id: AgentId,
  limit: number,
): void {
  db.run("UPDATE agents SET daily_send_limit = ? WHERE id = ?", limit, id);
}

export function setAgentSendAttachment(
  db: Db,
  id: AgentId,
  mode: SendAttachmentMode,
): void {
  db.run("UPDATE agents SET send_attachment = ? WHERE id = ?", mode, id);
}

/** Suspend an active agent. A revoked agent stays revoked. Returns whether it changed. */
export function suspendAgent(
  db: Db,
  id: AgentId,
  reason: SuspendedReason,
): boolean {
  return (
    db.run(
      "UPDATE agents SET status = 'suspended', suspended_reason = ? WHERE id = ? AND status = 'active'",
      reason,
      id,
    ) > 0
  );
}

export function touchAgent(db: Db, id: AgentId, at: number): void {
  db.run("UPDATE agents SET last_used_at = ? WHERE id = ?", at, id);
}

/**
 * Active agents not used since `before`. An agent never used counts from
 * when it was added.
 */
export function listInactiveAgents(db: Db, before: number): AgentRow[] {
  return db.all(
    AgentRow,
    `SELECT * FROM agents
      WHERE status = 'active' AND COALESCE(last_used_at, created_at) < ?
      ORDER BY id`,
    before,
  );
}
