// SEC02: the tier 2 tools added in v2 change nothing until the user approves,
// and only touch what the agent may name. The agent to hand an address over to
// is chosen by the user, never by the agent.
// See docs/05_development/00_test_plan.md「6-1. 項目一覧」 and
// docs/04_design/01_external/10_operation_list.md「4. 版ごとの範囲」
import { describe, expect, it } from "vitest";
import {
  approvalHarness,
  onlyApprovalId,
  ownAddress,
  requestIdOf,
} from "../helpers/approvals";
import { AGENT_OPERATIONS } from "../helpers/codes";
import { withDb } from "../helpers/db";
import { agentRow, userRow } from "../helpers/rows";
import type { OperationOutcome } from "../../src/ops/core/run-operation";
import { isAgentMessageId } from "../../src/shared/messages";
import { SCREEN_API } from "../../src/shared/screen-api";
import { findAddress, findAddressOwner } from "../../src/store/addresses";
import { insertAgent } from "../../src/store/agents";
import type { Db } from "../../src/store/db";
import { findMailConnectionByAddress } from "../../src/store/mail-connections";
import { findSenderKind } from "../../src/store/sender-kinds";
import { getUser, insertUser } from "../../src/store/users";
import { ViewRuleId, newId } from "../../src/shared/ids";
import { hasSharedViewRule, insertViewRule } from "../../src/store/view-rules";

function statusOf(outcome: OperationOutcome): string {
  if (outcome.kind !== "result") throw new Error("Expected a result.");
  return outcome.result.status;
}

async function setup(db: Db) {
  insertUser(db, userRow());
  const t = await approvalHarness(db, AGENT_OPERATIONS);
  const other = agentRow({ name: "Other" });
  insertAgent(db, other);
  const addressId = ownAddress(db, t.agent.id);
  // An address of the agent that the other agent uses too.
  const sharedAddress = async () => {
    const id = ownAddress(db, t.agent.id);
    await t.userCall("share_agent_address", {
      address_id: id,
      to_agent_id: other.id,
    });
    return id;
  };
  return { ...t, other, addressId, sharedAddress };
}

describe("SEC02 tier 2 tools of v2", () => {
  it("SEC02 changes nothing until the user approves", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const connected = await t.userCall("connect_mail", {
        address: "someone@personal.example",
      });
      if (connected.kind !== "result") throw new Error("Expected a result.");
      const personalId = SCREEN_API.connect_mail.output.parse(
        connected.result.data,
      ).address_id;
      const retention = getUser(db)?.retention_days;

      const sharedId = await t.sharedAddress();
      const calls: [string, Record<string, unknown>][] = [
        ["delete_address", { address_id: sharedId }],
        ["transfer_address", { address_id: t.addressId }],
        ["share_address", { address_id: t.addressId, to_agent_name: "Other" }],
        ["set_sender_kind", { sender: "news@example.com", kind: "promo" }],
        ["change_retention", { days: 1 }],
        ["disconnect_mail", { address_id: personalId }],
      ];
      const statuses: string[] = [];
      for (const [i, [tool, input]] of calls.entries()) {
        statuses.push(
          statusOf(
            await t.agentCall(tool, {
              ...input,
              request_key: `key-sec02-${i}`,
            }),
          ),
        );
      }
      return {
        statuses,
        address: findAddress(db, t.addressId)?.status,
        owner: findAddressOwner(db, t.addressId),
        shared: hasSharedViewRule(db, t.other.id, t.addressId),
        kind: findSenderKind(db, "news@example.com"),
        retentionKept: getUser(db)?.retention_days === retention,
        connection: findMailConnectionByAddress(db, personalId)?.status,
        agentId: t.agent.id,
      };
    });
    expect(outcome.statuses).toEqual(Array(6).fill("waiting_approval"));
    expect(outcome.address).toBe("active");
    expect(outcome.owner).toBe(outcome.agentId);
    expect(outcome.shared).toBe(false);
    expect(outcome.kind).toBeNull();
    expect(outcome.retentionKept).toBe(true);
    expect(outcome.connection).not.toBe("disconnected");
  });

  it("SEC02 refuses an address the agent does not own as if it did not exist", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const othersAddress = ownAddress(db, t.other.id);
      const statuses: string[] = [];
      for (const tool of [
        "delete_address",
        "transfer_address",
        "share_address",
      ]) {
        statuses.push(
          statusOf(
            await t.agentCall(tool, {
              address_id: othersAddress,
              request_key: `key-${tool}`,
            }),
          ),
        );
      }
      return statuses;
    });
    expect(outcome).toEqual(["not_found", "not_found", "not_found"]);
  });

  it("SEC02 does not let the agent choose the agent by ID", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      return t.agentCall("transfer_address", {
        address_id: t.addressId,
        to_agent_id: t.other.id,
        request_key: "key-transfer-id",
      });
    });
    expect(outcome).toMatchObject({ result: { status: "invalid_input" } });
  });

  it("SEC02 keeps a transfer pending until the user chooses an allowed agent", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const revoked = agentRow({ name: "Gone", status: "revoked" });
      insertAgent(db, revoked);
      await t.agentCall("transfer_address", {
        address_id: t.addressId,
        to_agent_name: "Other",
        request_key: "key-transfer-01",
      });
      const approvalId = onlyApprovalId(db);
      const noChoice = await t.userCall("approve", { approval_id: approvalId });
      const toRevoked = await t.userCall("approve", {
        approval_id: approvalId,
        to_agent_id: revoked.id,
      });
      const toSelf = await t.userCall("approve", {
        approval_id: approvalId,
        to_agent_id: t.agent.id,
      });
      const ownerBefore = findAddressOwner(db, t.addressId);
      const chosen = await t.userCall("approve", {
        approval_id: approvalId,
        to_agent_id: t.other.id,
      });
      return {
        noChoice,
        toRevoked,
        toSelf,
        ownerBefore,
        chosen,
        ownerAfter: findAddressOwner(db, t.addressId),
        agentId: t.agent.id,
        otherId: t.other.id,
      };
    });
    for (const refused of [
      outcome.noChoice,
      outcome.toRevoked,
      outcome.toSelf,
    ]) {
      expect(refused).toMatchObject({
        result: {
          status: "invalid_input",
          message_params: { field: "to_agent_id" },
        },
      });
    }
    expect(outcome.ownerBefore).toBe(outcome.agentId);
    expect(outcome.chosen).toMatchObject({ result: { status: "ok" } });
    expect(outcome.ownerAfter).toBe(outcome.otherId);
  });

  it("SEC02 shares with the agent the user chose, and deletes once approved", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      await t.agentCall("share_address", {
        address_id: t.addressId,
        request_key: "key-share-01",
      });
      const shared = await t.userCall("approve", {
        approval_id: onlyApprovalId(db),
        to_agent_id: t.other.id,
      });
      const isShared = hasSharedViewRule(db, t.other.id, t.addressId);
      await t.agentCall("delete_address", {
        address_id: t.addressId,
        request_key: "key-delete-01",
      });
      const deleted = await t.userCall("approve", {
        approval_id: onlyApprovalId(db),
      });
      return {
        shared: statusOf(shared),
        isShared,
        deleted: statusOf(deleted),
        address: findAddress(db, t.addressId)?.status,
      };
    });
    expect(outcome).toEqual({
      shared: "ok",
      isShared: true,
      deleted: "ok",
      address: "deleted",
    });
  });

  it("SEC02 gives the agent its own message once the user approves", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const connected = await t.userCall("connect_mail", {
        address: "someone@personal.example",
      });
      if (connected.kind !== "result") throw new Error("Expected a result.");
      const personalId = SCREEN_API.connect_mail.output.parse(
        connected.result.data,
      ).address_id;
      const calls: [string, Record<string, unknown>][] = [
        ["delete_address", { address_id: await t.sharedAddress() }],
        ["transfer_address", { address_id: ownAddress(db, t.agent.id) }],
        ["share_address", { address_id: ownAddress(db, t.agent.id) }],
        ["set_sender_kind", { sender: "news@example.com", kind: "promo" }],
        ["change_retention", { days: 30 }],
        ["disconnect_mail", { address_id: personalId }],
      ];
      const answers: { tool: string; status: string; message_id: string }[] =
        [];
      for (const [i, [tool, input]] of calls.entries()) {
        const asked = await t.agentCall(tool, {
          ...input,
          request_key: `key-sec02-ok-${i}`,
        });
        await t.userCall("approve", {
          approval_id: onlyApprovalId(db),
          to_agent_id: t.other.id,
        });
        const again = await t.agentCall(tool, {
          request_id: requestIdOf(asked),
        });
        if (again.kind !== "result") throw new Error("Expected a result.");
        answers.push({
          tool,
          status: again.result.status,
          message_id: again.result.message_id,
        });
      }
      return answers;
    });
    for (const answer of outcome) {
      expect(answer).toMatchObject({ status: "ok", message_id: "A30" });
      expect(isAgentMessageId(answer.message_id)).toBe(true);
    }
    expect(outcome).toHaveLength(6);
  });

  it("SEC02 lets the agent delete its own address that no other agent uses at once", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const result = await t.agentCall("delete_address", {
        address_id: t.addressId,
        request_key: "key-delete-own",
      });
      return { result, address: findAddress(db, t.addressId)?.status };
    });
    expect(outcome.result).toMatchObject({
      result: { status: "ok", message_id: "A23" },
    });
    expect(outcome.address).toBe("deleted");
  });

  it("SEC02 asks the user before deleting an address the user let another agent read", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      insertViewRule(db, {
        id: newId(ViewRuleId),
        agent_id: t.other.id,
        address_id: t.addressId,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "manual",
        origin_id: null,
        created_at: 0,
      });
      const result = await t.agentCall("delete_address", {
        address_id: t.addressId,
        request_key: "key-delete-read",
      });
      return { result, address: findAddress(db, t.addressId)?.status };
    });
    expect(statusOf(outcome.result)).toBe("waiting_approval");
    expect(outcome.address).toBe("active");
  });
});
