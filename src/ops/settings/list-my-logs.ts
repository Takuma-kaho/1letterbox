// list_my_logs: an agent sees the record of its own calls, newest first.
// Logs about others, or about quarantined mail, are not returned.
// See docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」
import { z } from "zod";
import { AuditLogId } from "../../shared/ids";
import { IsoTime, toIso } from "../../shared/time";
import { listAuditLogsByAgent } from "../../store/audit-logs";
import { Cursor, Limit, encodeCursor } from "../core/inputs";
import type { OperationDefinition } from "../core/operation";

const Input = z.strictObject({
  since: IsoTime.optional(),
  limit: Limit,
  cursor: Cursor.pipe(
    z.object({ at: z.number().int(), id: AuditLogId }),
  ).optional(),
});

type Output = {
  logs: {
    log_id: string;
    at: string;
    operation: string | null;
    result: string;
    target_id: string | null;
  }[];
  next_cursor: string | null;
};

export const listMyLogs: OperationDefinition<z.infer<typeof Input>, Output> = {
  name: "list_my_logs",
  actors: ["agent"],
  input: Input,
  writes: false,
  tier: () => 1,
  // It only reads the caller's own logs.
  inScope: () => true,
  run(ctx, input) {
    if (ctx.actor.type !== "agent")
      return { status: "not_available", message_id: "A18" };
    // Read one more than asked, to know whether there is a next page.
    const rows = listAuditLogsByAgent(ctx.db, ctx.actor.agent_id, {
      since: input.since ?? null,
      before: input.cursor ?? null,
      limit: input.limit + 1,
    });
    const page = rows.slice(0, input.limit);
    const last = page.at(-1);
    const hasMore = rows.length > input.limit && last !== undefined;
    return {
      status: "ok",
      data: {
        logs: page.map((row) => ({
          log_id: row.id,
          at: toIso(row.at),
          operation: row.operation,
          result: row.result,
          target_id: row.target_id,
        })),
        next_cursor: hasMore ? encodeCursor(last.at, last.id) : null,
      },
      message_id: hasMore ? "A22" : "A23",
    };
  },
};
