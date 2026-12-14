// list_logs: the user's history of everyone, with filters and pages.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { approvalHarness } from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { agentRow } from "../../../test/helpers/rows";
import type { AuditAction } from "../../shared/codes";
import { AgentId, AuditLogId, newId } from "../../shared/ids";
import { insertAgent } from "../../store/agents";
import { insertAuditLog } from "../../store/audit-logs";
import type { Db } from "../../store/db";
import { listLogs } from "./list-logs";

function log(
  db: Db,
  at: number,
  overrides: {
    agent_id?: AgentId | null;
    action?: AuditAction;
    actor?: "agent" | "user" | "system";
  } = {},
) {
  const id = newId(AuditLogId);
  insertAuditLog(db, {
    id,
    at,
    actor: overrides.actor ?? "agent",
    agent_id: overrides.agent_id ?? null,
    action: overrides.action ?? "tool_called",
    operation: overrides.action === undefined ? "list_mails" : null,
    result: "ok",
    target_id: null,
  });
  return id;
}

const Page = z.object({
  result: z.object({
    data: z.object({
      logs: z.array(z.object({ log_id: z.string() })),
      next_cursor: z.string().nullable(),
    }),
  }),
});

function ids(outcome: unknown): string[] {
  return Page.parse(outcome).result.data.logs.map((l) => l.log_id);
}

describe("list_logs", () => {
  it("lists everyone's logs newest first, with the agent's name", async () => {
    const outcome = await withDb(async (db) => {
      const t = await approvalHarness(db, [listLogs]);
      const other = agentRow({ name: "Other agent" });
      insertAgent(db, other);
      const a = log(db, 1_000, { agent_id: other.id });
      const b = log(db, 2_000, { actor: "user", action: "login_succeeded" });
      const c = log(db, 3_000, {
        actor: "system",
        agent_id: other.id,
        action: "agent_suspended",
      });
      return { result: await t.userCall("list_logs", {}), a, b, c };
    });
    expect(ids(outcome.result)).toEqual([outcome.c, outcome.b, outcome.a]);
    expect(outcome.result).toMatchObject({
      result: {
        status: "ok",
        data: {
          logs: [
            {
              actor: "system",
              agent_name: "Other agent",
              action: "agent_suspended",
              at: "1970-01-01T00:00:03.000Z",
            },
            { actor: "user", agent_id: null, agent_name: null },
            { actor: "agent", operation: "list_mails" },
          ],
          next_cursor: null,
        },
      },
    });
  });

  it("filters by agent, action and period", async () => {
    const outcome = await withDb(async (db) => {
      const t = await approvalHarness(db, [listLogs]);
      const one = agentRow();
      const two = agentRow();
      insertAgent(db, one);
      insertAgent(db, two);
      log(db, 1_000, { agent_id: one.id });
      const mine = log(db, 2_000, { agent_id: one.id });
      log(db, 2_500, { agent_id: two.id });
      log(db, 2_600, { agent_id: one.id, action: "approved", actor: "user" });
      log(db, 3_000, { agent_id: one.id });
      return {
        result: await t.userCall("list_logs", {
          agent_id: one.id,
          action: "tool_called",
          since: new Date(2_000).toISOString(),
          until: new Date(3_000).toISOString(),
        }),
        mine,
      };
    });
    expect(ids(outcome.result)).toEqual([outcome.mine]);
  });

  it("pages with the cursor, keeping rows at the same time in order", async () => {
    const outcome = await withDb(async (db) => {
      const t = await approvalHarness(db, [listLogs]);
      const all = [log(db, 1_000), log(db, 1_000), log(db, 1_000)];
      const first = await t.userCall("list_logs", { limit: 2 });
      const cursor = Page.parse(first).result.data.next_cursor ?? undefined;
      const second = await t.userCall("list_logs", { limit: 2, cursor });
      return { all, first, second };
    });
    const expected = [...outcome.all].sort().reverse();
    expect([...ids(outcome.first), ...ids(outcome.second)]).toEqual(expected);
    expect(outcome.second).toMatchObject({
      result: { data: { next_cursor: null } },
    });
  });

  it("refuses a cursor it did not make", async () => {
    const outcome = await withDb(async (db) => {
      const t = await approvalHarness(db, [listLogs]);
      return t.userCall("list_logs", { cursor: "not-a-cursor" });
    });
    expect(outcome).toMatchObject({
      result: { status: "invalid_input", message_params: { field: "cursor" } },
    });
  });

  it("is not a tool an agent can call", async () => {
    const outcome = await withDb(async (db) => {
      const t = await approvalHarness(db, [listLogs]);
      return t.agentCall("list_logs", {});
    });
    expect(outcome).toMatchObject({ result: { status: "not_available" } });
  });
});
