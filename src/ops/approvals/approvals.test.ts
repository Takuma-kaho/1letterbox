// Branches of the approval parts that the common flow never reaches: they
// guard against bugs, and must fail instead of going on.
import { describe, expect, it } from "vitest";
import {
  approvableOperation,
  approvalHarness,
} from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { agentRow } from "../../../test/helpers/rows";
import { ApprovalId, SessionId, WaitId, newId } from "../../shared/ids";
import { insertAgent } from "../../store/agents";
import {
  findApproval,
  insertApproval,
  type ApprovalRow,
} from "../../store/approval-requests";
import type { Db } from "../../store/db";
import { findWait, insertWait, type WaitRow } from "../../store/waits";
import {
  expireApproval,
  requestApproval,
  resumeApprovalWait,
} from "./approvals";
import { decisionOperations } from "./approve";
import type { OperationContext } from "../core/operation";

function context(db: Db, actor: OperationContext["actor"]): OperationContext {
  return {
    db,
    actor,
    now: 10_000,
    limits: { edition: "self-hosted" },
    wake: () => undefined,
    notify: () => undefined,
  };
}

function approval(
  agentId: ApprovalRow["agent_id"],
  overrides: Partial<ApprovalRow> = {},
): ApprovalRow {
  return {
    id: newId(ApprovalId),
    agent_id: agentId,
    kind: "operation",
    target_id: null,
    operation: "register_service",
    operation_input: {},
    status: "pending",
    created_at: 1_000,
    expires_at: 601_000,
    decided_at: null,
    ...overrides,
  };
}

function waitRow(
  agentId: WaitRow["agent_id"],
  overrides: Partial<WaitRow> = {},
): WaitRow {
  return {
    id: newId(WaitId),
    agent_id: agentId,
    tool: "register_service",
    input: {},
    status: "waiting_approval",
    approval_id: null,
    result: null,
    started_at: 1_000,
    expires_at: 601_000,
    ...overrides,
  };
}

describe("requestApproval", () => {
  it("refuses a person's call and an operation that is not a tool", async () => {
    await withDb((db) => {
      const { op } = approvableOperation();
      const user = context(db, { type: "user", session_id: newId(SessionId) });
      expect(() => requestApproval(user, op, {})).toThrow();
      const agent = context(db, {
        type: "agent",
        agent_id: agentRow().id,
        credential_id: null,
      });
      expect(() =>
        requestApproval(agent, { ...op, name: "approve" }, {}),
      ).toThrow("Only tools can be approved.");
    });
  });
});

describe("resumeApprovalWait", () => {
  it("fails for a wait without its request, or an ended wait without a result", async () => {
    await withDb((db) => {
      const agent = agentRow();
      const ctx = context(db, {
        type: "agent",
        agent_id: agent.id,
        credential_id: null,
      });
      expect(() =>
        resumeApprovalWait(
          ctx,
          waitRow(agent.id, { approval_id: newId(ApprovalId) }),
        ),
      ).toThrow("A wait has no approval request.");
      expect(() =>
        resumeApprovalWait(ctx, waitRow(agent.id, { status: "done" })),
      ).toThrow("An ended wait has no result.");
    });
  });
});

describe("expireApproval", () => {
  it("ends only the waits still waiting, and wakes only those", async () => {
    const outcome = await withDb((db) => {
      const agent = agentRow();
      insertAgent(db, agent);
      const row = approval(agent.id);
      insertApproval(db, row);
      const open = waitRow(agent.id, { approval_id: row.id });
      const ended = waitRow(agent.id, { approval_id: row.id });
      for (const w of [open, ended]) insertWait(db, { ...w, result: null });
      db.run(
        "UPDATE waits SET status = 'done', result = '{}' WHERE id = ?",
        ended.id,
      );
      const woken: string[] = [];
      expireApproval(
        {
          ...context(db, {
            type: "agent",
            agent_id: agent.id,
            credential_id: null,
          }),
          wake: (key) => woken.push(key),
        },
        row,
      );
      return {
        woken,
        open: findWait(db, open.id)?.status,
        ended: findWait(db, ended.id)?.status,
        approval: findApproval(db, row.id)?.status,
        openId: open.id,
      };
    });
    expect(outcome.woken).toEqual([`wait:${outcome.openId}`]);
    expect(outcome).toMatchObject({
      open: "expired",
      ended: "done",
      approval: "expired",
    });
  });
});

describe("approve, kinds and definitions it cannot run", () => {
  for (const overrides of [
    { kind: "operation", operation: null },
    // No such operation is registered in this harness.
    { kind: "operation", operation: "send_mail" },
  ] as const) {
    it(`fails for a ${overrides.kind} request (${overrides.operation ?? "no operation"})`, async () => {
      const outcome = await withDb(async (db) => {
        const t = await approvalHarness(db, []);
        const row = approval(t.agent.id, {
          ...overrides,
          expires_at: t.clock.now() + 60_000,
        });
        insertApproval(db, row);
        return t.userCall("approve", { approval_id: row.id });
      });
      expect(outcome).toEqual({ kind: "failed" });
    });
  }

  it("fails when run for a request that is not there", async () => {
    await withDb((db) => {
      const [approve, reject] = decisionOperations(() => undefined);
      const ctx = context(db, { type: "user", session_id: newId(SessionId) });
      for (const op of [approve, reject])
        expect(() =>
          op?.run(ctx, { approval_id: newId(ApprovalId) }, undefined),
        ).toThrow();
    });
  });
});
