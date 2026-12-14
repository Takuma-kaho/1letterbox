// list_my_waits: an agent lists its own recent waits (newest first) so it can
// recover a request_id after pausing a turn or losing context.
// Returns IDs, tool names, statuses, and timestamps only — never input,
// stored results, codes, or mail contents (SEC07/SEC08).
// See docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」「3-6. 待つときの流れ」
import { z } from "zod";
import type { ToolName, WaitStatus } from "../../shared/codes";
import { toIso } from "../../shared/time";
import { findApproval } from "../../store/approval-requests";
import type { Db } from "../../store/db";
import { listWaitsByAgent, type WaitRow } from "../../store/waits";
import type { OperationDefinition } from "../core/operation";

const Input = z.strictObject({
  limit: z.number().int().min(1).max(50).default(20),
});

type WaitSummary = {
  request_id: string;
  tool: ToolName;
  status: WaitStatus;
  started_at: string;
  expires_at: string;
};

type Output = {
  waits: WaitSummary[];
};

function currentStatusOf(db: Db, wait: WaitRow, now: number): WaitStatus {
  if (wait.status === "waiting_arrival" && wait.expires_at <= now) {
    return "not_arrived";
  }
  if (wait.status === "waiting_approval" && wait.approval_id !== null) {
    const approval = findApproval(db, wait.approval_id);
    if (approval?.status === "pending" && approval.expires_at <= now) {
      return "expired";
    }
  }
  return wait.status;
}

export const listMyWaits: OperationDefinition<z.infer<typeof Input>, Output> = {
  name: "list_my_waits",
  actors: ["agent"],
  input: Input,
  writes: false,
  tier: () => 1,
  // Only reads the caller's own waits.
  inScope: () => true,
  run(ctx, input) {
    if (ctx.actor.type !== "agent") {
      return { status: "not_available", message_id: "A18" };
    }
    const rows = listWaitsByAgent(ctx.db, ctx.actor.agent_id, input.limit);
    return {
      status: "ok",
      data: {
        waits: rows.map((row) => ({
          request_id: row.id,
          tool: row.tool,
          status: currentStatusOf(ctx.db, row, ctx.now),
          started_at: toIso(row.started_at),
          expires_at: toIso(row.expires_at),
        })),
      },
      message_id: "A23",
    };
  },
};
