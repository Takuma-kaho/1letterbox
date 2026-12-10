// SEC02: tier 2 operations do not run without an approval, and tools not in
// v1 cannot be called. See docs/05_development/00_test_plan.md「6-1. 項目一覧」
import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import { z } from "zod";
import { TOOL_NAMES } from "../../src/shared/codes";
import { AddressId, ApprovalId, newId } from "../../src/shared/ids";
import { findAgent } from "../../src/store/agents";
import {
  ORIGIN,
  addAgent,
  addSession,
  callTool,
  mcpRequest,
  rpcBody,
  toolNamesOf,
  withAppDb,
} from "../helpers/app";

const NOT_IN_V1 = [
  "delete_address",
  "transfer_address",
  "share_address",
  "set_sender_kind",
  "change_retention",
  "disconnect_mail",
];
const HUMAN_ONLY = [
  "approve",
  "reject",
  "rename_agent",
  "allow_personal_sender",
  "add_personal_send_rule",
  "connect_mail",
  "disconnect_sending",
  "resume_agent",
  "list_all_mails",
];

describe("SEC02 tools outside v1 and human-only operations", () => {
  it("SEC02 lists only v1 tools", async () => {
    const { key } = await addAgent();
    const body = await rpcBody(await mcpRequest("tools/list", {}, key));
    const names = toolNamesOf(body);
    for (const name of names) expect(TOOL_NAMES).toContain(name);
    for (const name of [...NOT_IN_V1, ...HUMAN_ONLY])
      expect(names).not.toContain(name);
  });

  it("SEC02 returns not_available when an agent calls a tool outside v1 or a human-only operation", async () => {
    const { key } = await addAgent();
    for (const name of [...NOT_IN_V1, ...HUMAN_ONLY]) {
      const body = await callTool(key, name, { request_key: "key-0001" });
      expect(body).toMatchObject({
        result: {
          isError: true,
          structuredContent: { status: "not_available" },
        },
      });
    }
  });

  it("SEC02 keeps personal sending widening tier 3 and requires approval for tier 2 widening via change_permission", async () => {
    const { agent, key } = await addAgent();
    const session = await addSession();

    // Tier 3 widening (personal sending) is never allowed for agents.
    for (const args of [
      {
        item: "personal_sender",
        action: "add",
        value: { address_id: newId(AddressId) },
        request_key: "sec02-personal-01",
      },
      {
        item: "send_rule",
        action: "add",
        value: {
          scope: "personal",
          address_id: newId(AddressId),
          recipient: "@example.com",
        },
        request_key: "sec02-personal-02",
      },
    ]) {
      const body = await callTool(key, "change_permission", args);
      expect(body).toMatchObject({
        result: {
          isError: true,
          structuredContent: { status: "not_available" },
        },
      });
    }

    // Tier 2 widening waits for approval and does not apply when rejected.
    const pendingCall = callTool(key, "change_permission", {
      item: "links",
      action: "set",
      value: { mode: "all" },
      request_key: "sec02-widen-01",
    });

    // Wait briefly until the pending approval row exists, confirm the setting
    // has not changed yet, then reject it to unblock the call.
    let approvalId: ApprovalId | null = null;
    for (let i = 0; i < 40 && approvalId === null; i++) {
      approvalId = await withAppDb(
        (db) =>
          db.first(
            z.object({ id: ApprovalId }),
            "SELECT id FROM approval_requests WHERE agent_id = ? AND status = 'pending'",
            agent.id,
          )?.id ?? null,
      );
      if (approvalId === null) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
    expect(approvalId).not.toBeNull();
    const beforeDecision = await withAppDb((db) => findAgent(db, agent.id));
    expect(beforeDecision?.links).toBe("verified_only");

    const rejectRes = await exports.default.fetch(`${ORIGIN}/api/ops/reject`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: `__Host-session=${session}`,
      },
      body: JSON.stringify({ approval_id: approvalId }),
    });
    expect(rejectRes.status).toBe(200);

    const body = await pendingCall;
    expect(body).toMatchObject({
      result: {
        structuredContent: { status: "rejected" },
      },
    });
    const afterReject = await withAppDb((db) => findAgent(db, agent.id));
    expect(afterReject?.links).toBe("verified_only");
  });
});
