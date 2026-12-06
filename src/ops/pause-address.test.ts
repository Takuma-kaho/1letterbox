import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { agentWithAddress } from "../../test/helpers/mailbox";
import { addressRow } from "../../test/helpers/rows";
import { SessionId, newId } from "../shared/ids";
import { findAddress, insertAddress } from "../store/addresses";
import type { Db } from "../store/db";
import type { OperationContext } from "./operation";
import { pauseAddress, resumeAddress } from "./pause-address";

function userContext(db: Db): OperationContext {
  return {
    db,
    actor: { type: "user", session_id: newId(SessionId) },
    now: 5_000,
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

  it("does not let an agent resume an address the user paused, or take that pause over", async () => {
    const [pause, resume, address] = await withDb(async (db) => {
      const { caller, addressId } = await agentWithAddress(db);
      pauseAddress.run(
        userContext(db),
        { address_id: addressId, request_key: "key-user" },
        undefined,
      );
      const pause = await caller.call("pause_address", {
        address_id: addressId,
        request_key: "key-0002",
      });
      const resume = await caller.call("resume_address", {
        address_id: addressId,
        request_key: "key-0003",
      });
      return [pause, resume, findAddress(db, addressId)] as const;
    });
    expect(pause).toMatchObject({ result: { status: "ok" } });
    expect(resume).toMatchObject({
      result: { status: "not_available", message_id: "A18" },
    });
    expect(address).toMatchObject({ status: "paused", paused_by: "user" });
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
