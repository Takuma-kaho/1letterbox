// The audit_logs table. Rows are only added. They are deleted only after the
// keep period. They never hold codes, bodies, or subjects.
// See docs/04_design/02_internal/01_data_structure.md「3-25. `audit_logs`」 and
// docs/04_design/01_external/07_security.md「6-1. 記録すること」
import { z } from "zod";
import { ACTOR_TYPES, AUDIT_ACTIONS, TOOL_NAMES } from "../shared/codes";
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
