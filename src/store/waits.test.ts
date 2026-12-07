import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { agentRow } from "../../test/helpers/rows";
import { ApprovalId, WaitId, newId } from "../shared/ids";
import { insertAgent } from "./agents";
import { insertApproval } from "./approval-requests";
import type { Db } from "./db";
import {
  endWait,
  findWait,
  insertWait,
  linkWaitToApproval,
  listWaitsByAgent,
  listWaitsByApproval,
} from "./waits";

function addWait(db: Db) {
  const agent = agentRow();
  insertAgent(db, agent);
  const id = newId(WaitId);
  insertWait(db, {
    id,
    agent_id: agent.id,
    tool: "get_code",
    input: { service: "Example" },
    status: "waiting_arrival",
    approval_id: null,
    result: null,
    started_at: 1_000,
    expires_at: 301_000,
  });
  return { id, agentId: agent.id };
}

describe("waits", () => {
  it("links a wait to an approval and takes the approval's expiry", async () => {
    const found = await withDb((db) => {
      const { id, agentId } = addWait(db);
      const approvalId = newId(ApprovalId);
      insertApproval(db, {
        id: approvalId,
        agent_id: agentId,
        kind: "code",
        target_id: null,
        operation: null,
        operation_input: null,
        status: "pending",
        created_at: 2_000,
        expires_at: 602_000,
        decided_at: null,
      });
      linkWaitToApproval(db, id, approvalId, 602_000);
      return {
        wait: findWait(db, id),
        linked: listWaitsByApproval(db, approvalId).map((w) => w.id),
        id,
        approvalId,
      };
    });
    expect(found.wait).toMatchObject({
      status: "waiting_approval",
      approval_id: found.approvalId,
      expires_at: 602_000,
      input: { service: "Example" },
    });
    expect(found.linked).toEqual([found.id]);
  });

  it("ends a wait once, so a decided result is never replaced", async () => {
    const found = await withDb((db) => {
      const { id } = addWait(db);
      return {
        first: endWait(db, id, "done", { status: "ok" }),
        second: endWait(db, id, "cancelled", { status: "not_found" }),
        wait: findWait(db, id),
      };
    });
    expect(found.first).toBe(true);
    expect(found.second).toBe(false);
    expect(found.wait).toMatchObject({
      status: "done",
      result: { status: "ok" },
    });
  });

  it("lists waits of one agent newest first with a limit", async () => {
    const listed = await withDb((db) => {
      const a1 = agentRow({ name: "Agent-1" });
      const a2 = agentRow({ name: "Agent-2" });
      insertAgent(db, a1);
      insertAgent(db, a2);
      const w1 = newId(WaitId);
      const w2 = newId(WaitId);
      const w3 = newId(WaitId);
      const other = newId(WaitId);
      insertWait(db, {
        id: w1,
        agent_id: a1.id,
        tool: "get_code",
        input: {},
        status: "waiting_arrival",
        approval_id: null,
        result: null,
        started_at: 1_000,
        expires_at: 301_000,
      });
      insertWait(db, {
        id: w2,
        agent_id: a1.id,
        tool: "send_mail",
        input: {},
        status: "waiting_approval",
        approval_id: null,
        result: null,
        started_at: 2_000,
        expires_at: 86_402_000,
      });
      insertWait(db, {
        id: w3,
        agent_id: a1.id,
        tool: "register_service",
        input: {},
        status: "done",
        approval_id: null,
        result: null,
        started_at: 3_000,
        expires_at: 3_603_000,
      });
      insertWait(db, {
        id: other,
        agent_id: a2.id,
        tool: "send_mail",
        input: {},
        status: "waiting_approval",
        approval_id: null,
        result: null,
        started_at: 4_000,
        expires_at: 86_404_000,
      });
      return {
        ids: listWaitsByAgent(db, a1.id, 2).map((w) => w.id),
        w2,
        w3,
      };
    });
    expect(listed.ids).toEqual([listed.w3, listed.w2]);
  });
});
