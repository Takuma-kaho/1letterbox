// list_logs: the user sees the record of everyone (agents, the user, and
// automatic actions), newest first, with filters by agent, action and period.
// No mail content or codes are in the record.
// See docs/04_design/02_internal/04_screen_detail.md「3-11. S09 記録（S07 設定の「履歴」タブ）」
import { z } from "zod";
import { AuditLogId } from "../../shared/ids";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import { listAuditLogs } from "../../store/audit-logs";
import { Cursor, encodeCursor } from "../core/inputs";
import type { OperationDefinition } from "../core/operation";

const LogCursor = Cursor.pipe(
  z.object({ at: z.number().int(), id: AuditLogId }),
);

export const listLogs: OperationDefinition<
  ParsedScreenInput<"list_logs">,
  ScreenOutput<"list_logs">
> = {
  name: "list_logs",
  actors: ["user"],
  input: SCREEN_API.list_logs.input,
  writes: false,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    const cursor =
      input.cursor === undefined ? null : LogCursor.safeParse(input.cursor);
    if (cursor !== null && !cursor.success)
      return {
        status: "invalid_input",
        message_id: "A08",
        message_params: { field: "cursor" },
      };
    // Read one more than asked, to know whether there is a next page.
    const rows = listAuditLogs(ctx.db, {
      agent_id: input.agent_id ?? null,
      action: input.action ?? null,
      since: input.since === undefined ? null : Date.parse(input.since),
      until: input.until === undefined ? null : Date.parse(input.until),
      before: cursor?.data ?? null,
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
          actor: row.actor,
          agent_id: row.agent_id,
          agent_name: row.agent_name,
          action: row.action,
          operation: row.operation,
          result: row.result,
          target_id: row.target_id,
        })),
        next_cursor: hasMore ? encodeCursor(last.at, last.id) : null,
      },
      message_id: "I05",
    };
  },
};
