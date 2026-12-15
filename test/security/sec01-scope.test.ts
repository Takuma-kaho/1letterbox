import { describe, expect, it } from "vitest";
import { withDb } from "../helpers/db";
import { agentWithAddress } from "../helpers/mailbox";
import { AddressId, SessionId, newId } from "../../src/shared/ids";
import { pauseAddress } from "../../src/ops/addresses/pause-address";
import { findAddress } from "../../src/store/addresses";
import { z } from "zod";
import { ApprovalId } from "../../src/shared/ids";
import {
  approvableOperation,
  approvalHarness,
  ownAddress,
  requestIdOf,
} from "../helpers/approvals";
import { agentRow } from "../helpers/rows";

function count(outcome: unknown): number {
  if (
    typeof outcome === "object" &&
    outcome !== null &&
    "result" in outcome &&
    typeof outcome.result === "object" &&
    outcome.result !== null &&
    "data" in outcome.result &&
    typeof outcome.result.data === "object" &&
    outcome.result.data !== null &&
    "mails" in outcome.result.data &&
    Array.isArray(outcome.result.data.mails)
  )
    return outcome.result.data.mails.length;
  throw new Error("Not a list result.");
}

describe("SEC01 list_mails stays within the agent's reach", () => {
  it("SEC01 does not list mails of another agent's address", async () => {
    const outcome = await withDb(async (db) => {
      const other = await agentWithAddress(db);
      other.add();
      const me = await agentWithAddress(db);
      return me.caller.call("list_mails");
    });
    expect(count(outcome)).toBe(0);
  });

  it("SEC01 returns not_found for another agent's address and for an address that does not exist", async () => {
    const outcomes = await withDb(async (db) => {
      const other = await agentWithAddress(db);
      const me = await agentWithAddress(db);
      return [
        await me.caller.call("list_mails", { address_id: other.addressId }),
        await me.caller.call("list_mails", { address_id: newId(AddressId) }),
      ];
    });
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({
        result: { status: "not_found", message_id: "A07" },
      });
  });

  it("SEC01 returns not_found for another agent's address, even one the user paused", async () => {
    const outcomes = await withDb(async (db) => {
      const other = await agentWithAddress(db);
      const me = await agentWithAddress(db);
      const first = await me.caller.call("pause_address", {
        address_id: other.addressId,
        request_key: "key-0002",
      });
      pauseAddress.run(
        {
          db,
          actor: { type: "user", session_id: newId(SessionId) },
          now: 5_000,
          limits: { edition: "self-hosted" },
          wake: () => undefined,
          notify: () => undefined,
        },
        { address_id: other.addressId, request_key: "key-user" },
        undefined,
      );
      const second = await me.caller.call("resume_address", {
        address_id: other.addressId,
        request_key: "key-0003",
      });
      return [first, second, findAddress(db, other.addressId)?.paused_by];
    });
    expect(outcomes[0]).toMatchObject({ result: { status: "not_found" } });
    expect(outcomes[1]).toMatchObject({ result: { status: "not_found" } });
    expect(outcomes[2]).toBe("user");
  });

  it("SEC01 returns not_found when reading another agent's mail", async () => {
    const outcome = await withDb(async (db) => {
      const other = await agentWithAddress(db);
      const mail = other.add();
      const me = await agentWithAddress(db);
      return me.caller.call("read_mail", { mail_id: mail.id });
    });
    expect(outcome).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
  });
});

describe("SEC01 waits stay with the agent that started them", () => {
  it("SEC01 returns not_found for another agent's request_id", async () => {
    const outcome = await withDb(async (db) => {
      const { op } = approvableOperation();
      const t = await approvalHarness(db, [op]);
      const first = await t.agentCall("register_service", {
        request_key: "key-0001",
        address_id: ownAddress(db, t.agent.id),
      });
      const other = await approvalHarness(db, [op], agentRow());
      return other.agentCall("register_service", {
        request_id: requestIdOf(first),
      });
    });
    expect(outcome).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
  });

  it("SEC01 asks no approval for another agent's address", async () => {
    const outcome = await withDb(async (db) => {
      const { op } = approvableOperation();
      const owner = await approvalHarness(db, [op]);
      const addressId = ownAddress(db, owner.agent.id);
      const me = await approvalHarness(db, [op], agentRow());
      const result = await me.agentCall("register_service", {
        request_key: "key-0001",
        address_id: addressId,
      });
      const approvals = db.all(
        z.object({ id: ApprovalId }),
        "SELECT id FROM approval_requests",
      );
      return { result, approvals: approvals.length };
    });
    expect(outcome.result).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
    expect(outcome.approvals).toBe(0);
  });

  it("SEC01 returns not_found for a request_id of another tool", async () => {
    const outcome = await withDb(async (db) => {
      const { op } = approvableOperation();
      const t = await approvalHarness(db, [op, { ...op, name: "get_code" }]);
      const first = await t.agentCall("register_service", {
        request_key: "key-0001",
        address_id: ownAddress(db, t.agent.id),
      });
      return t.agentCall("get_code", { request_id: requestIdOf(first) });
    });
    expect(outcome).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
  });
});
