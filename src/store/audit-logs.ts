// The audit_logs table. Rows are only added. They are deleted only after the
// keep period. They never hold codes, bodies, or subjects.
// See docs/04_design/02_internal/01_data_structure.md「3-25. `audit_logs`」 and
// docs/04_design/01_external/07_security.md「6-1. 記録すること」
import { z } from "zod";
import { ACTOR_TYPES, AUDIT_ACTIONS, TOOL_NAMES } from "../shared/codes";
import type { AuditAction } from "../shared/codes";
import { AgentId, AuditLogId } from "../shared/ids";
import type { Db } from "./db";

export const AuditLogRow = z.object({
  id: AuditLogId,
  at: z.number().int(),
  actor: z.enum(ACTOR_TYPES),
  agent_id: AgentId.nullable(),
  action: z.enum(AUDIT_ACTIONS),
  operation: z.enum(TOOL_NAMES).nullable(),
  result: z.string(),
  target_id: z.string().nullable(),
});
export type AuditLogRow = z.infer<typeof AuditLogRow>;

export function insertAuditLog(db: Db, row: AuditLogRow): void {
  db.run(
    `INSERT INTO audit_logs (id, at, actor, agent_id, "action", operation, result, target_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.at,
    row.actor,
    row.agent_id,
    row.action,
    row.operation,
    row.result,
    row.target_id,
  );
}

/** How many logs of one action there are from `since` on. */
export function countAuditLogsSince(
  db: Db,
  action: AuditAction,
  since: number,
): number {
  return (
    db.first(
      z.object({ n: z.number() }),
      `SELECT COUNT(*) AS n FROM audit_logs WHERE "action" = ? AND at >= ?`,
      action,
      since,
    )?.n ?? 0
  );
}

/**
 * The logs of one agent's own actions, newest first. Rows about the agent
 * made by others (the user's approvals) are not included. `before` is the cursor: the `at` and `id`
 * of the last row of the previous page. Rows at the same time are ordered by ID.
 */
export function listAuditLogsByAgent(
  db: Db,
  agentId: AgentId,
  options: {
    since: number | null;
    before: { at: number; id: AuditLogId } | null;
    limit: number;
  },
): AuditLogRow[] {
  const { since, before, limit } = options;
  return db.all(
    AuditLogRow,
    `SELECT * FROM audit_logs
      WHERE agent_id = ? AND actor = 'agent'
        AND (? IS NULL OR at >= ?)
        AND (? IS NULL OR at < ? OR (at = ? AND id < ?))
      ORDER BY at DESC, id DESC
      LIMIT ?`,
    agentId,
    since,
    since,
    before?.at ?? null,
    before?.at ?? null,
    before?.at ?? null,
    before?.id ?? null,
    limit,
  );
}

/** Delete logs older than the keep period. Returns how many were deleted. */
export function deleteAuditLogsBefore(db: Db, before: number): number {
  return db.run("DELETE FROM audit_logs WHERE at < ?", before);
}

/** A log row with the name of the agent it is about, for the history screen. */
export type ScreenAuditLogRow = AuditLogRow & { agent_name: string | null };

/**
 * Logs of everyone, newest first, for the user. Each filter is left out when
 * null. `before` is the cursor, as in listAuditLogsByAgent.
 */
export function listAuditLogs(
  db: Db,
  options: {
    agent_id: AgentId | null;
    action: AuditAction | null;
    since: number | null;
    until: number | null;
    before: { at: number; id: AuditLogId } | null;
    limit: number;
  },
): ScreenAuditLogRow[] {
  const { agent_id, action, since, until, before, limit } = options;
  return db.all(
    AuditLogRow.extend({ agent_name: z.string().nullable() }),
    `SELECT l.*, a.name AS agent_name FROM audit_logs l
      LEFT JOIN agents a ON a.id = l.agent_id
      WHERE (? IS NULL OR l.agent_id = ?)
        AND (? IS NULL OR l."action" = ?)
        AND (? IS NULL OR l.at >= ?)
        AND (? IS NULL OR l.at < ?)
        AND (? IS NULL OR l.at < ? OR (l.at = ? AND l.id < ?))
      ORDER BY l.at DESC, l.id DESC
      LIMIT ?`,
    agent_id,
    agent_id,
    action,
    action,
    since,
    since,
    until,
    until,
    before?.at ?? null,
    before?.at ?? null,
    before?.at ?? null,
    before?.id ?? null,
    limit,
  );
}
