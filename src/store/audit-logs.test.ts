import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { AgentId, AuditLogId, newId } from "../shared/ids";
import {
  deleteAuditLogsBefore,
  insertAuditLog,
  listAuditLogsByAgent,
  type AuditLogRow,
} from "./audit-logs";

function logRow(
  agentId: AgentId,
  at: number,
  id = newId(AuditLogId),
): AuditLogRow {
  return {
    id,
    at,
    actor: "agent",
    agent_id: agentId,
    action: "tool_called",
    operation: "list_my_logs",
    result: "ok",
    target_id: null,
  };
}

describe("audit_logs", () => {
  it("lists one agent's logs, newest first, without other agents' logs", async () => {
    const mine = newId(AgentId);
    const other = newId(AgentId);
    const rows = await withDb((db) => {
      insertAuditLog(db, logRow(mine, 1));
      insertAuditLog(db, logRow(mine, 3));
      insertAuditLog(db, logRow(other, 2));
      return listAuditLogsByAgent(db, mine, {
        since: null,
        before: null,
        limit: 10,
      });
    });
    expect(rows.map((r) => r.at)).toEqual([3, 1]);
  });

  it("lists only logs at or after `since`", async () => {
    const agentId = newId(AgentId);
    const rows = await withDb((db) => {
      for (const at of [1, 2, 3]) insertAuditLog(db, logRow(agentId, at));
      return listAuditLogsByAgent(db, agentId, {
        since: 2,
        before: null,
        limit: 10,
      });
    });
    expect(rows.map((r) => r.at)).toEqual([3, 2]);
  });

  it("pages with the cursor without skipping or repeating rows at the same time", async () => {
    const agentId = newId(AgentId);
    const pages = await withDb((db) => {
      for (const id of [
        "log_aaaaaaaaaaaaaaaa",
        "log_bbbbbbbbbbbbbbbb",
        "log_cccccccccccccccc",
      ]) {
        insertAuditLog(db, logRow(agentId, 5, AuditLogId.parse(id)));
      }
      insertAuditLog(
        db,
        logRow(agentId, 4, AuditLogId.parse("log_dddddddddddddddd")),
      );
      const first = listAuditLogsByAgent(db, agentId, {
        since: null,
        before: null,
        limit: 2,
      });
      const last = first.at(-1);
      if (last === undefined) throw new Error("no rows");
      const second = listAuditLogsByAgent(db, agentId, {
        since: null,
        before: { at: last.at, id: last.id },
        limit: 2,
      });
      return [first.map((r) => r.id), second.map((r) => r.id)];
    });
    expect(pages).toEqual([
      ["log_cccccccccccccccc", "log_bbbbbbbbbbbbbbbb"],
      ["log_aaaaaaaaaaaaaaaa", "log_dddddddddddddddd"],
    ]);
  });

  it("deletes only logs older than the given time", async () => {
    const agentId = newId(AgentId);
    const [deleted, rest] = await withDb((db) => {
      insertAuditLog(db, logRow(agentId, 1));
      insertAuditLog(db, logRow(agentId, 2));
      return [
        deleteAuditLogsBefore(db, 2),
        listAuditLogsByAgent(db, agentId, {
          since: null,
          before: null,
          limit: 10,
        }),
      ] as const;
    });
    expect(deleted).toBe(1);
    expect(rest.map((r) => r.at)).toEqual([2]);
  });
});
