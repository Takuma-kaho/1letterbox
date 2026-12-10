// The approval_requests table: what an agent asked the user to approve.
// It never holds a code or mail content. For an operation, it holds the name
// and the checked input, which are IDs and names only.
// See docs/04_design/02_internal/01_data_structure.md「3-22. `approval_requests`」
import { z } from "zod";
import { APPROVAL_KINDS, APPROVAL_STATUSES, TOOL_NAMES } from "../shared/codes";
import type { ApprovalStatus } from "../shared/codes";
import { AgentId, ApprovalId, MailId, OutgoingMailId } from "../shared/ids";
import type { Db } from "./db";

export const ApprovalRow = z.object({
  id: ApprovalId,
  agent_id: AgentId,
  kind: z.enum(APPROVAL_KINDS),
  /** The code or the outgoing mail, for those kinds. */
  target_id: z.string().nullable(),
  operation: z.enum(TOOL_NAMES).nullable(),
  operation_input: z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .nullable(),
  status: z.enum(APPROVAL_STATUSES),
  created_at: z.number().int(),
  expires_at: z.number().int(),
  decided_at: z.number().int().nullable(),
});
export type ApprovalRow = z.output<typeof ApprovalRow>;

export function insertApproval(db: Db, row: ApprovalRow): void {
  db.run(
    `INSERT INTO approval_requests (id, agent_id, kind, target_id, operation, operation_input,
      status, created_at, expires_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.agent_id,
    row.kind,
    row.target_id,
    row.operation,
    row.operation_input === null ? null : JSON.stringify(row.operation_input),
    row.status,
    row.created_at,
    row.expires_at,
    row.decided_at,
  );
}

export function findApproval(db: Db, id: ApprovalId): ApprovalRow | null {
  return db.first(
    ApprovalRow,
    "SELECT * FROM approval_requests WHERE id = ?",
    id,
  );
}

/**
 * Decide a pending request. Only a pending one changes, so a double press
 * or a late decision cannot replace the first. Returns whether it changed.
 */
export function decideApproval(
  db: Db,
  id: ApprovalId,
  status: Exclude<ApprovalStatus, "pending">,
  at: number,
): boolean {
  return (
    db.run(
      "UPDATE approval_requests SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
      status,
      at,
      id,
    ) > 0
  );
}

/** Requests still waiting for the user at the given time, oldest first. */
export function listPendingApprovals(db: Db, now: number): ApprovalRow[] {
  return db.all(
    ApprovalRow,
    `SELECT * FROM approval_requests WHERE status = 'pending' AND expires_at > ?
      ORDER BY created_at, id`,
    now,
  );
}

/** Pending approval rows for one agent (including any not yet cleaned up). */
export function listPendingApprovalsByAgent(
  db: Db,
  agentId: AgentId,
): ApprovalRow[] {
  return db.all(
    ApprovalRow,
    "SELECT * FROM approval_requests WHERE agent_id = ? AND status = 'pending' ORDER BY created_at, id",
    agentId,
  );
}

export function countPendingApprovalsByAgent(
  db: Db,
  agentId: AgentId,
  now: number,
): number {
  return (
    db.first(
      z.object({ n: z.number().int() }),
      "SELECT COUNT(*) AS n FROM approval_requests WHERE agent_id = ? AND status = 'pending' AND expires_at > ?",
      agentId,
      now,
    )?.n ?? 0
  );
}

/** Pending requests past their limit at `now`, not yet marked expired. */
export function listOverdueApprovals(db: Db, now: number): ApprovalRow[] {
  return db.all(
    ApprovalRow,
    `SELECT * FROM approval_requests WHERE status = 'pending' AND expires_at <= ?
      ORDER BY expires_at, id`,
    now,
  );
}

/** How many of an agent's requests the user rejected since `since`. */
export function countRejectedApprovalsSince(
  db: Db,
  agentId: AgentId,
  since: number,
): number {
  return (
    db.first(
      z.object({ n: z.number().int() }),
      "SELECT COUNT(*) AS n FROM approval_requests WHERE agent_id = ? AND status = 'rejected' AND decided_at >= ?",
      agentId,
      since,
    )?.n ?? 0
  );
}

/** Pending code approval linked to a received mail, if any. */
export function findPendingApprovalForMail(
  db: Db,
  mailId: MailId,
  now: number,
): ApprovalRow | null {
  return db.first(
    ApprovalRow,
    `SELECT ar.* FROM approval_requests ar
      JOIN codes c ON c.id = ar.target_id
      WHERE ar.kind = 'code' AND ar.status = 'pending' AND ar.expires_at > ? AND c.mail_id = ?
      ORDER BY ar.created_at, ar.id LIMIT 1`,
    now,
    mailId,
  );
}

/** Pending send approval linked to an outgoing mail, if any. */
export function findPendingApprovalForOutgoingMail(
  db: Db,
  outgoingMailId: OutgoingMailId,
  now: number,
): ApprovalRow | null {
  return db.first(
    ApprovalRow,
    `SELECT * FROM approval_requests
      WHERE kind = 'send' AND status = 'pending' AND expires_at > ? AND target_id = ?
      ORDER BY created_at, id LIMIT 1`,
    now,
    outgoingMailId,
  );
}

/** Received and outgoing mail IDs that currently have a live pending approval. */
export function listPendingMailApprovalTargets(
  db: Db,
  now: number,
): { mailIds: MailId[]; outgoingIds: OutgoingMailId[] } {
  const codeRows = db.all(
    z.object({ mail_id: MailId }),
    `SELECT DISTINCT c.mail_id FROM approval_requests ar
      JOIN codes c ON c.id = ar.target_id
      WHERE ar.kind = 'code' AND ar.status = 'pending' AND ar.expires_at > ?`,
    now,
  );
  const sendRows = db.all(
    z.object({ target_id: OutgoingMailId }),
    `SELECT DISTINCT target_id FROM approval_requests
      WHERE kind = 'send' AND status = 'pending' AND expires_at > ? AND target_id IS NOT NULL`,
    now,
  );
  return {
    mailIds: codeRows.map((r) => r.mail_id),
    outgoingIds: sendRows.map((r) => r.target_id),
  };
}

/**
 * The agent's request for the files of one received mail that is approved,
 * or still pending and in time. One request covers every file of the mail.
 */
export function findAttachmentApproval(
  db: Db,
  agentId: AgentId,
  mailId: MailId,
  status: "approved" | "pending",
  now: number,
): ApprovalRow | null {
  return db.first(
    ApprovalRow,
    `SELECT * FROM approval_requests
      WHERE kind = 'attachment' AND agent_id = ? AND target_id = ? AND status = ?
        AND (status = 'approved' OR expires_at > ?)
      ORDER BY created_at DESC, id LIMIT 1`,
    agentId,
    mailId,
    status,
    now,
  );
}
