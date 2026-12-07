// SEC11: a double press, an expired approval, and an approval whose target
// changed while it waited do not run anything. SEC02 and SEC03 for approvals
// are here too. See docs/05_development/00_test_plan.md「6-1. 項目一覧」
import { describe, expect, it } from "vitest";
import {
  CALL_WAIT_MS,
  OPERATION_APPROVAL_TTL_MS,
} from "../../src/shared/config";
import { ApprovalId, WaitId } from "../../src/shared/ids";
import { pauseAddress } from "../../src/store/addresses";
import { suspendAgent } from "../../src/store/agents";
import { findApproval } from "../../src/store/approval-requests";
import type { Db } from "../../src/store/db";
import { findWait } from "../../src/store/waits";
import {
  approvableOperation,
  approvalHarness,
  onlyApprovalId,
  ownAddress,
  requestIdOf,
} from "../helpers/approvals";
import { withDb } from "../helpers/db";

async function asked(db: Db) {
  const { op, state } = approvableOperation();
  const t = await approvalHarness(db, [op]);
  const addressId = ownAddress(db, t.agent.id);
  const first = await t.agentCall("register_service", {
    request_key: "key-0001",
    address_id: addressId,
  });
  const approvalId = onlyApprovalId(db);
  return { ...t, state, addressId, waitId: requestIdOf(first), approvalId };
}

function statusOf(db: Db, approvalId: ApprovalId, waitId: WaitId) {
  return {
    approval: findApproval(db, approvalId)?.status,
    wait: findWait(db, waitId)?.status,
    agentGets: findWait(db, waitId)?.result,
  };
}

describe("SEC02 tier 2 operations need the user's approval", () => {
  it("SEC02 does not run a tier 2 call that was never decided, even after it expires", async () => {
    const runs = await withDb(async (db) => {
      const t = await asked(db);
      t.clock.advance(OPERATION_APPROVAL_TTL_MS);
      await t.agentCall("register_service", { request_id: t.waitId });
      return t.state.runs;
    });
    expect(runs).toBe(0);
  });
});

describe("SEC03 agents cannot decide approvals", () => {
  it("SEC03 returns not_available when an agent calls approve or reject, and the request stays pending", async () => {
    const outcome = await withDb(async (db) => {
      const t = await asked(db);
      const approve = await t.agentCall("approve", {
        approval_id: t.approvalId,
      });
      const reject = await t.agentCall("reject", {
        approval_id: t.approvalId,
      });
      return { approve, reject, ...statusOf(db, t.approvalId, t.waitId) };
    });
    for (const result of [outcome.approve, outcome.reject])
      expect(result).toMatchObject({
        result: { status: "not_available", message_id: "A18" },
      });
    expect(outcome.approval).toBe("pending");
  });
});

describe("SEC11 approvals that must not run", () => {
  it("SEC11 runs once on a double press, and a later reject does not change it", async () => {
    const outcome = await withDb(async (db) => {
      const t = await asked(db);
      const first = await t.userCall("approve", { approval_id: t.approvalId });
      const second = await t.userCall("approve", { approval_id: t.approvalId });
      const reject = await t.userCall("reject", { approval_id: t.approvalId });
      return {
        first,
        second,
        reject,
        runs: t.state.runs,
        ...statusOf(db, t.approvalId, t.waitId),
      };
    });
    expect(outcome.runs).toBe(1);
    for (const result of [outcome.first, outcome.second, outcome.reject])
      expect(result).toMatchObject({
        result: { status: "ok", message_id: "I02" },
      });
    expect(outcome.approval).toBe("approved");
    expect(outcome.wait).toBe("done");
  });

  it("SEC11 does not run an approval pressed after it expired", async () => {
    const outcome = await withDb(async (db) => {
      const t = await asked(db);
      t.clock.advance(OPERATION_APPROVAL_TTL_MS);
      const screen = await t.userCall("approve", { approval_id: t.approvalId });
      return {
        screen,
        runs: t.state.runs,
        ...statusOf(db, t.approvalId, t.waitId),
      };
    });
    expect(outcome.screen).toMatchObject({
      result: { status: "expired", message_id: "I04" },
    });
    expect(outcome.runs).toBe(0);
    expect(outcome.approval).toBe("expired");
    expect(outcome.agentGets).toEqual({ status: "expired", message_id: "A05" });
  });

  it("SEC11 runs an approval pressed 1 ms before it expires", async () => {
    const runs = await withDb(async (db) => {
      const t = await asked(db);
      // The first call already waited CALL_WAIT_MS.
      t.clock.advance(OPERATION_APPROVAL_TTL_MS - CALL_WAIT_MS - 1);
      await t.userCall("approve", { approval_id: t.approvalId });
      return t.state.runs;
    });
    expect(runs).toBe(1);
  });

  it("SEC11 does not run when the agent was suspended while it waited", async () => {
    const outcome = await withDb(async (db) => {
      const t = await asked(db);
      db.transaction(() => suspendAgent(db, t.agent.id, "anomaly"));
      const screen = await t.userCall("approve", { approval_id: t.approvalId });
      return {
        screen,
        runs: t.state.runs,
        ...statusOf(db, t.approvalId, t.waitId),
      };
    });
    expect(outcome.screen).toMatchObject({
      result: { status: "not_found", message_id: "I13" },
    });
    expect(outcome.runs).toBe(0);
    expect(outcome.approval).toBe("cancelled");
    expect(outcome.wait).toBe("cancelled");
    expect(outcome.agentGets).toEqual({
      status: "not_found",
      message_id: "A07",
    });
  });

  it("SEC11 does not run when its target left the agent's reach while it waited", async () => {
    const outcome = await withDb(async (db) => {
      const t = await asked(db);
      db.transaction(() => pauseAddress(db, t.addressId, "user", 2_000));
      const screen = await t.userCall("approve", { approval_id: t.approvalId });
      const again = await t.agentCall("register_service", {
        request_id: t.waitId,
      });
      const pressAgain = await t.userCall("approve", {
        approval_id: t.approvalId,
      });
      return { screen, again, pressAgain, runs: t.state.runs };
    });
    expect(outcome.screen).toMatchObject({
      result: { status: "not_found", message_id: "I14" },
    });
    expect(outcome.again).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
    expect(outcome.pressAgain).toMatchObject({
      result: { status: "not_found", message_id: "I14" },
    });
    expect(outcome.runs).toBe(0);
  });
});
