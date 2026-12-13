// The waits table: calls that wait for a code to arrive or for an approval.
// Its ID is the request_id an agent calls again with. Results hold IDs and
// states only, never codes.
// See docs/04_design/02_internal/01_data_structure.md「3-7. `waits`」
import { z } from "zod";
import { TOOL_NAMES, WAIT_STATUSES } from "../shared/codes";
import type { WaitStatus } from "../shared/codes";
import { AgentId, ApprovalId, WaitId } from "../shared/ids";
import type { Db } from "./db";

const Json = z.string().transform((text): unknown => JSON.parse(text));

export const WaitRow = z.object({
  id: WaitId,
  agent_id: AgentId,
  tool: z.enum(TOOL_NAMES),
  /** The checked input of the first call. */
  input: Json,
  status: z.enum(WAIT_STATUSES),
  approval_id: ApprovalId.nullable(),
  /** The result once decided: IDs and states only. */
  result: Json.nullable(),
  started_at: z.number().int(),
  expires_at: z.number().int(),
});
export type WaitRow = z.output<typeof WaitRow>;

export function insertWait(
  db: Db,
  row: Omit<WaitRow, "input" | "result"> & { input: unknown; result: null },
): void {
  db.run(
    `INSERT INTO waits (id, agent_id, tool, input, status, approval_id, result, started_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.agent_id,
    row.tool,
    JSON.stringify(row.input),
    row.status,
    row.approval_id,
    null,
    row.started_at,
    row.expires_at,
  );
}

export function findWait(db: Db, id: WaitId): WaitRow | null {
  return db.first(WaitRow, "SELECT * FROM waits WHERE id = ?", id);
}

/** The waits linked to an approval request. */
export function listWaitsByApproval(db: Db, approvalId: ApprovalId): WaitRow[] {
  return db.all(
    WaitRow,
    "SELECT * FROM waits WHERE approval_id = ? ORDER BY id",
    approvalId,
  );
}

/** Start waiting for an approval: link it and take its expiry. */
export function linkWaitToApproval(
  db: Db,
  id: WaitId,
  approvalId: ApprovalId,
  expiresAt: number,
): void {
  db.run(
    "UPDATE waits SET status = 'waiting_approval', approval_id = ?, expires_at = ? WHERE id = ?",
    approvalId,
    expiresAt,
    id,
  );
}

/**
 * End a wait with its result. The result must hold IDs and states only.
 * Only a wait that is still waiting changes, so a decided result is never
 * replaced. Returns whether it changed.
 */
export function endWait(
  db: Db,
  id: WaitId,
  status: Exclude<WaitStatus, "waiting_arrival" | "waiting_approval">,
  result: unknown,
): boolean {
  return (
    db.run(
      `UPDATE waits SET status = ?, result = ?
        WHERE id = ? AND status IN ('waiting_arrival', 'waiting_approval')`,
      status,
      JSON.stringify(result),
      id,
    ) > 0
  );
}

/** Recent waits of one agent, newest first. */
export function listWaitsByAgent(
  db: Db,
  agentId: AgentId,
  limit: number,
): WaitRow[] {
  return db.all(
    WaitRow,
    `SELECT * FROM waits WHERE agent_id = ?
      ORDER BY started_at DESC, id DESC LIMIT ?`,
    agentId,
    limit,
  );
}

/** Waits for a code to arrive that passed their limit at `now`. */
export function listOverdueArrivalWaits(db: Db, now: number): WaitRow[] {
  return db.all(
    WaitRow,
    `SELECT * FROM waits WHERE status = 'waiting_arrival' AND expires_at <= ?
      ORDER BY expires_at, id`,
    now,
  );
}
