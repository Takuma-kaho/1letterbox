import { describe, expect, it } from "vitest";
import {
  approvalHarness,
  onlyApprovalId,
  ownAddress,
  requestIdOf,
} from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { agentWithAddress } from "../../../test/helpers/mailbox";
import { addressRow } from "../../../test/helpers/rows";
import { SessionId, newId } from "../../shared/ids";
import { findAddress, insertAddress } from "../../store/addresses";
import type { Db } from "../../store/db";
import type { OperationContext } from "../core/operation";
import { pauseAddress, resumeAddress } from "./pause-address";

function userContext(db: Db): OperationContext {
  return {
    db,
    actor: { type: "user", session_id: newId(SessionId) },
    now: 5_000,
    limits: { edition: "self-hosted" },
    wake: () => undefined,
    notify: () => undefined,
  };
}

describe("pause_address and resume_address", () => {
  it("lets an agent pause its own address and resume it", async () => {
    const [paused, resumed] = await withDb(async (db) => {
      const { caller, addressId } = await agentWithAddress(db);
      const pause = await caller.call("pause_address", {
        address_id: addressId,
        request_key: "key-0002",
      });
      const paused = findAddress(db, addressId);
      const resume = await caller.call("resume_address", {
        address_id: addressId,
        request_key: "key-0003",
      });
      return [
        { pause, paused },
        { resume, address: findAddress(db, addressId) },
      ] as const;
    });
    expect(paused.pause).toMatchObject({
      result: { status: "ok", message_id: "A23" },
    });
    expect(paused.paused).toMatchObject({
      status: "paused",
      paused_by: "agent",
    });
    expect(paused.paused?.paused_at).not.toBeNull();
    expect(resumed.resume).toMatchObject({ result: { status: "ok" } });
    expect(resumed.address).toMatchObject({
      status: "active",
      paused_at: null,
      paused_by: null,
    });
  });

  it("requires approval to resume an address the user paused, and cannot take that pause over", async () => {
    const outcome = await withDb(async (db) => {
      const h = await approvalHarness(db, [pauseAddress, resumeAddress]);
      const addressId = ownAddress(db, h.agent.id);
      await h.userCall("pause_address", {
        address_id: addressId,
        request_key: "key-user-01",
      });
      const agentPause = await h.agentCall("pause_address", {
        address_id: addressId,
        request_key: "key-0002",
      });
      const first = await h.agentCall("resume_address", {
        address_id: addressId,
        request_key: "key-0003",
      });
      const whileWaiting = findAddress(db, addressId);
      const approvalId = onlyApprovalId(db);
      const screen = await h.userCall("approve", { approval_id: approvalId });
      const afterApprove = await h.agentCall("resume_address", {
        request_id: requestIdOf(first),
      });
      return {
        agentPause,
        first,
        whileWaiting,
        screen,
        afterApprove,
        resumed: findAddress(db, addressId),
      };
    });
    expect(outcome.agentPause).toMatchObject({ result: { status: "ok" } });
    expect(outcome.first).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
    expect(outcome.whileWaiting).toMatchObject({
      status: "paused",
      paused_by: "user",
    });
    expect(outcome.screen).toMatchObject({
      result: { status: "ok", message_id: "I02" },
    });
    expect(outcome.afterApprove).toMatchObject({
      result: { status: "ok", message_id: "A30" },
    });
    expect(outcome.resumed).toMatchObject({
      status: "active",
      paused_at: null,
      paused_by: null,
    });
  });

  it("keeps a user-paused address paused when the user rejects resume_address", async () => {
    const outcome = await withDb(async (db) => {
      const h = await approvalHarness(db, [pauseAddress, resumeAddress]);
      const addressId = ownAddress(db, h.agent.id);
      await h.userCall("pause_address", {
        address_id: addressId,
        request_key: "key-user-01",
      });
      const first = await h.agentCall("resume_address", {
        address_id: addressId,
        request_key: "key-0003",
      });
      await h.userCall("reject", { approval_id: onlyApprovalId(db) });
      const afterReject = await h.agentCall("resume_address", {
        request_id: requestIdOf(first),
      });
      return { afterReject, address: findAddress(db, addressId) };
    });
    expect(outcome.afterReject).toMatchObject({
      result: { status: "rejected", message_id: "A04" },
    });
    expect(outcome.address).toMatchObject({
      status: "paused",
      paused_by: "user",
    });
  });

  it("cancels a pending resume request once the user resumes, so it cannot lift a later pause", async () => {
    const outcome = await withDb(async (db) => {
      const h = await approvalHarness(db, [pauseAddress, resumeAddress]);
      const addressId = ownAddress(db, h.agent.id);
      const pause = (key: string) =>
        h.userCall("pause_address", {
          address_id: addressId,
          request_key: key,
        });
      await pause("key-user-01");
      const first = await h.agentCall("resume_address", {
        address_id: addressId,
        request_key: "key-0003",
      });
      const approvalId = onlyApprovalId(db);
      await h.userCall("resume_address", {
        address_id: addressId,
        request_key: "key-user-02",
      });
      await pause("key-user-03");
      const lateApprove = await h.userCall("approve", {
        approval_id: approvalId,
      });
      const afterCancel = await h.agentCall("resume_address", {
        request_id: requestIdOf(first),
      });
      return { lateApprove, afterCancel, address: findAddress(db, addressId) };
    });
    expect(outcome.lateApprove).toMatchObject({
      result: { status: "not_found" },
    });
    expect(outcome.afterCancel).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
    expect(outcome.address).toMatchObject({
      status: "paused",
      paused_by: "user",
    });
  });

  it("lets the user resume an address the user paused", async () => {
    const address = await withDb(async (db) => {
      const { addressId } = await agentWithAddress(db);
      const ctx = userContext(db);
      const input = { address_id: addressId, request_key: "key-user" };
      pauseAddress.run(ctx, input, undefined);
      expect(resumeAddress.inScope(ctx, input)).toBe(true);
      resumeAddress.run(ctx, input, undefined);
      return findAddress(db, addressId);
    });
    expect(address?.status).toBe("active");
  });

  it("returns not_found for a personal address and for a deleted address", async () => {
    const outcomes = await withDb(async (db) => {
      const { caller, addressId } = await agentWithAddress(db);
      const personal = addressRow({
        kind: "personal",
        address: "me@personal.example",
      });
      insertAddress(db, personal);
      const forPersonal = await caller.call("pause_address", {
        address_id: personal.id,
        request_key: "key-0002",
      });
      db.run("UPDATE addresses SET status = 'deleted' WHERE id = ?", addressId);
      const forDeleted = await caller.call("pause_address", {
        address_id: addressId,
        request_key: "key-0003",
      });
      return [forPersonal, forDeleted];
    });
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({ result: { status: "not_found" } });
  });

  it("does nothing for an address that is already in the asked state", async () => {
    const address = await withDb(async (db) => {
      const { caller, addressId } = await agentWithAddress(db);
      await caller.call("resume_address", {
        address_id: addressId,
        request_key: "key-0002",
      });
      return findAddress(db, addressId);
    });
    expect(address?.status).toBe("active");
  });
});
