// The request_keys table: the first result of each request_key, so a repeated
// call is not run twice. Results hold IDs and states only, never codes or
// mail content.
// See docs/04_design/02_internal/01_data_structure.md「3-6. `request_keys`」 and
// docs/04_design/01_external/06_data_exchange.md「3-8. 同じ呼び出しを2回しても安全にする」
import { z } from "zod";
import { TOOL_NAMES } from "../shared/codes";
import type { ToolName } from "../shared/codes";
import { AgentId } from "../shared/ids";
import type { Db } from "./db";

export const RequestKeyRow = z.object({
  agent_id: AgentId,
  request_key: z.string(),
  operation: z.enum(TOOL_NAMES),
  result: z.string().transform((text): unknown => JSON.parse(text)),
  created_at: z.number().int(),
});
export type RequestKeyRow = z.output<typeof RequestKeyRow>;

export function findRequestKey(
  db: Db,
  agentId: AgentId,
  requestKey: string,
): RequestKeyRow | null {
  return db.first(
    RequestKeyRow,
    "SELECT * FROM request_keys WHERE agent_id = ? AND request_key = ?",
    agentId,
    requestKey,
  );
}

export function insertRequestKey(
  db: Db,
  row: {
    agent_id: AgentId;
    request_key: string;
    operation: ToolName;
    result: unknown;
    created_at: number;
  },
): void {
  db.run(
    "INSERT INTO request_keys (agent_id, request_key, operation, result, created_at) VALUES (?, ?, ?, ?, ?)",
    row.agent_id,
    row.request_key,
    row.operation,
    JSON.stringify(row.result),
    row.created_at,
  );
}

/** Update the stored result of a request_key after post-transaction delivery completes. */
export function updateRequestKeyResult(
  db: Db,
  agentId: AgentId,
  requestKey: string,
  result: unknown,
): void {
  db.run(
    "UPDATE request_keys SET result = ? WHERE agent_id = ? AND request_key = ?",
    JSON.stringify(result),
    agentId,
    requestKey,
  );
}

/** Delete results made before the given time. Returns how many were deleted. */
export function deleteRequestKeysBefore(db: Db, before: number): number {
  return db.run("DELETE FROM request_keys WHERE created_at < ?", before);
}
