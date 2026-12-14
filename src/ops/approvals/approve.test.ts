// Tier 2 calls through an approval: asking, deciding, and calling again
// with request_id.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  approvableOperation,
  approvalHarness,
  onlyApprovalId,
  ownAddress,
  requestIdOf,
} from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { decisionOperations } from "./approve";
import { AuditLogId, ApprovalId, newId } from "../../shared/ids";
import { insertAuditLog, listAuditLogsByAgent } from "../../store/audit-logs";
import type { Db } from "../../store/db";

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
  it("runs in the agent's name when the user approves while it waits", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      let screen: unknown = null;
      t.waiter.onWait = async () => {
        screen = await t.userCall("approve", {
          approval_id: onlyApprovalId(db),
        });
      };
      const result = await t.ask();
      return {
        result,
        screen,
        runs: t.state.runs,
        own: listAuditLogsByAgent(db, t.agent.id, {
          since: null,
          before: null,
          limit: 10,
        }),
        all: db.all(
          AuditRow,
          "SELECT actor, action, result FROM audit_logs ORDER BY at, actor",
        ),
        addressId: t.addressId,
      };
    });
    expect(outcome.screen).toEqual({
      kind: "result",
      result: { status: "ok", message_id: "I02" },
    });
    expect(outcome.result).toEqual({
      kind: "result",
      result: {
        status: "ok",
        data: { address_id: outcome.addressId },
        message_id: "A30",
      },
    });
    expect(outcome.runs).toBe(1);
    // The user's approval is kept, but not among the agent's own logs.
    expect(outcome.all).toContainEqual({
      actor: "user",
      action: "approved",
      result: "ok",
    });
    expect(outcome.own.map((log) => [log.actor, log.result])).toEqual([
      ["agent", "ok"],
    ]);
  });

  it("returns rejected (A04) when the user rejects, without running", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      let screen: unknown = null;
      t.waiter.onWait = async () => {
        screen = await t.userCall("reject", {
          approval_id: onlyApprovalId(db),
        });
      };
      return { result: await t.ask(), screen, runs: t.state.runs };
    });
    expect(outcome.screen).toMatchObject({
      result: { status: "rejected", message_id: "I03" },
    });
    expect(outcome.result).toMatchObject({
      result: { status: "rejected", message_id: "A04" },
    });
    expect(outcome.runs).toBe(0);
  });
});

describe("calling again with request_id", () => {
  it("returns the decided result when the user approved in between", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const first = await t.ask();
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      const again = await t.agentCall("register_service", {
        // Other fields are ignored on a call again.
        request_id: requestIdOf(first),
        address_id: "not-checked",
      });
      const repeat = await t.ask();
      return { again, repeat, runs: t.state.runs };
    });
    expect(outcome.again).toMatchObject({
      result: { status: "ok", message_id: "A30" },
    });
    // The same request_key gets the same result, and does not run again.
    expect(outcome.repeat).toMatchObject({
      result: { status: "ok", message_id: "A30" },
    });
    expect(outcome.runs).toBe(1);
  });
});

describe("approve and reject", () => {
  it("prepares nothing for an input that is not an approve input, or without the store", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const [approve] = decisionOperations(() => undefined);
      if (approve?.prepare === undefined) throw new Error("No prepare.");
      const config = t.deps.config;
      return {
        invalid: await t.userCall("approve", { approval_id: "nope" }),
        noStore: await approve.prepare(config, {}, undefined),
        badInput: await approve.prepare(config, { approval_id: 1 }, db),
      };
    });
    expect(outcome.invalid).toMatchObject({
      result: { status: "invalid_input" },
    });
    expect(outcome.noStore).toEqual({});
    expect(outcome.badInput).toEqual({});
  });

  it("returns not_found for a request that does not exist", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      return t.userCall("approve", { approval_id: newId(ApprovalId) });
    });
    expect(outcome).toMatchObject({ result: { status: "not_found" } });
  });

  it("keeps the user's decisions out of the agent's own logs", async () => {
    const logs = await withDb(async (db) => {
      const t = await setup(db);
      insertAuditLog(db, {
        id: newId(AuditLogId),
        at: 5_000,
        actor: "user",
        agent_id: t.agent.id,
        action: "approved",
        operation: "register_service",
        result: "ok",
        target_id: null,
      });
      return listAuditLogsByAgent(db, t.agent.id, {
        since: null,
        before: null,
        limit: 10,
      });
    });
    expect(logs).toEqual([]);
  });
});

const AuditRow = z.object({
  actor: z.string(),
  action: z.string(),
  result: z.string(),
});
