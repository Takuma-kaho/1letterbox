// Tier 2 calls in the common flow: they wait for the user instead of
// running, and the agent calls again with request_id.
import { describe, expect, it } from "vitest";
import {
  approvableOperation,
  approvalHarness,
  onlyApprovalId,
  ownAddress,
  requestIdOf,
} from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { CALL_WAIT_MS, OPERATION_APPROVAL_TTL_MS } from "../../shared/config";
import { isAgentMessageId } from "../../shared/messages";
import type { AddressId } from "../../shared/ids";
import { findApproval } from "../../store/approval-requests";
import type { Db } from "../../store/db";
import { findRequestKey } from "../../store/request-keys";
import { findWait } from "../../store/waits";
import { isWaiting, type OperationDefinition } from "./operation";

async function setup(db: Db) {
  const { op, state } = approvableOperation();
  const h = await approvalHarness(db, [op]);
  const addressId = ownAddress(db, h.agent.id);
  const ask = (requestKey = "key-0001") =>
    h.agentCall("register_service", {
      request_key: requestKey,
      address_id: addressId,
    });
  return { ...h, state, addressId, ask };
}

describe("a tier 2 call by an agent", () => {
  it("does not run, and waits for the user with request_id and A02", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const result = await t.ask();
      const approval = findApproval(db, onlyApprovalId(db));
      const wait = findWait(db, requestIdOf(result));
      return {
        result,
        runs: t.state.runs,
        approval,
        wait,
        now: t.clock.now(),
        stored: findRequestKey(db, t.agent.id, "key-0001")?.result,
      };
    });
    const requestId = requestIdOf(outcome.result);
    expect(outcome.runs).toBe(0);
    expect(outcome.result).toEqual({
      kind: "result",
      result: {
        status: "waiting_approval",
        request_id: requestId,
        retry_after: 1,
        message_id: "A02",
      },
    });
    expect(outcome.approval).toMatchObject({
      kind: "operation",
      operation: "register_service",
      status: "pending",
      expires_at: outcome.now - CALL_WAIT_MS + OPERATION_APPROVAL_TTL_MS,
    });
    expect(outcome.wait).toMatchObject({
      tool: "register_service",
      status: "waiting_approval",
      approval_id: outcome.approval?.id,
      expires_at: outcome.approval?.expires_at,
    });
    expect(outcome.stored).toEqual({
      status: "waiting_approval",
      message_id: "A02",
      request_id: requestId,
    });
  });

  it("runs prepare and afterCommit when an approved operation defines them", async () => {
    const outcome = await withDb(async (db) => {
      const { op } = approvableOperation();
      const events: string[] = [];
      const withPrepare: OperationDefinition<
        { request_key: string; address_id: AddressId },
        { address_id: AddressId },
        { token: string }
      > = {
        name: op.name,
        actors: op.actors,
        approvable: true,
        recall: true,
        input: op.input,
        writes: op.writes,
        tier: () => 2,
        inScope: (ctx, input) => op.inScope(ctx, input),
        storedResult: (result) => result,
        prepare: () => {
          events.push("prepare");
          return Promise.resolve({ token: "prepared-value" });
        },
        run(_ctx, input, prepared) {
          events.push(`run:${JSON.stringify(prepared)}`);
          // A screen message, as operations the screen calls too end with.
          return {
            status: "ok",
            data: { address_id: input.address_id },
            message_id: "I05",
          };
        },
        afterCommit: (_env, step, prepared) => {
          const kind = isWaiting(step) ? "waiting" : step.status;
          events.push(`afterCommit:${kind}:${JSON.stringify(prepared)}`);
          return Promise.resolve(step);
        },
      };
      const t = await approvalHarness(db, [withPrepare]);
      const first = await t.agentCall("register_service", {
        request_key: "key-0001",
        address_id: ownAddress(db, t.agent.id),
      });
      // Asking runs prepare and afterCommit, as every call does, but not run:
      // afterCommit only sees the waiting step.
      const asked = [...events];
      events.length = 0;
      const screen = await t.userCall("approve", {
        approval_id: onlyApprovalId(db),
      });
      const approved = [...events];
      const after = await t.agentCall("register_service", {
        request_id: requestIdOf(first),
      });
      return { first, screen, after, asked, approved };
    });
    expect(outcome.first).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
    expect(outcome.screen).toMatchObject({
      result: { status: "ok", message_id: "I02" },
    });
    expect(outcome.after).toMatchObject({
      result: { status: "ok", message_id: "A30" },
    });
    // The MCP answer refuses screen messages, so the agent must get its own.
    if (outcome.after.kind !== "result") throw new Error("Expected a result.");
    expect(isAgentMessageId(outcome.after.result.message_id)).toBe(true);
    expect(outcome.asked).toEqual([
      "prepare",
      'afterCommit:waiting:{"token":"prepared-value"}',
    ]);
    expect(outcome.approved).toEqual([
      "prepare",
      'run:{"token":"prepared-value"}',
      'afterCommit:ok:{"token":"prepared-value"}',
    ]);
  });
});

describe("calling again with request_id", () => {
  it("gives the short next_step while the same wait goes on", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const first = await t.ask();
      const again = await t.agentCall("register_service", {
        // Other fields are ignored on a call again.
        request_id: requestIdOf(first),
        address_id: "not-checked",
      });
      return { first, again };
    });
    expect(outcome.again).toEqual({
      kind: "result",
      result: {
        status: "waiting_approval",
        request_id: requestIdOf(outcome.first),
        retry_after: 1,
        message_id: "A14",
      },
    });
  });

  it("continues the same wait for a repeated request_key, without a second request", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const first = await t.ask();
      const repeat = await t.ask();
      onlyApprovalId(db);
      return { first, repeat };
    });
    expect(outcome.repeat).toMatchObject({
      result: {
        status: "waiting_approval",
        request_id: requestIdOf(outcome.first),
        message_id: "A14",
      },
    });
  });

  it("returns expired (A05) once the operation approval TTL has passed", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const first = await t.ask();
      const approvalId = onlyApprovalId(db);
      t.clock.advance(OPERATION_APPROVAL_TTL_MS);
      const again = await t.agentCall("register_service", {
        request_id: requestIdOf(first),
      });
      const later = await t.agentCall("register_service", {
        request_id: requestIdOf(first),
      });
      return { again, later, approval: findApproval(db, approvalId) };
    });
    for (const result of [outcome.again, outcome.later])
      expect(result).toMatchObject({
        result: { status: "expired", message_id: "A05" },
      });
    expect(outcome.approval?.status).toBe("expired");
  });

  it("ends at the operation approval limit inside a call that is still waiting", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const first = await t.ask();
      // 20 seconds before the limit: this call waits 20 seconds, not CALL_WAIT_MS.
      t.clock.advance(OPERATION_APPROVAL_TTL_MS - CALL_WAIT_MS - 20_000);
      const again = await t.agentCall("register_service", {
        request_id: requestIdOf(first),
      });
      return { again, ms: t.waiter.waits.map((w) => w.ms) };
    });
    expect(outcome.ms.at(-1)).toBe(20_000);
    expect(outcome.again).toMatchObject({
      result: { status: "expired", message_id: "A05" },
    });
  });

  it("checks the shape of request_id", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      return t.agentCall("register_service", { request_id: "wt_short" });
    });
    expect(outcome).toMatchObject({
      result: {
        status: "invalid_input",
        message_params: { field: "request_id" },
      },
    });
  });
});
