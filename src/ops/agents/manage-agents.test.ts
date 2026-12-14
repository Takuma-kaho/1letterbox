import { describe, expect, it } from "vitest";
import { onlyApprovalId } from "../../../test/helpers/approvals";
import { codeSetup } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import {
  TEST_ADDRESS_DOMAIN,
  TEST_ENCRYPTION_KEY,
} from "../../../test/helpers/executor";
import { mailRow } from "../../../test/helpers/rows";
import { FakeWaiter } from "../../../test/helpers/waiter";
import { ServiceId, newId } from "../../shared/ids";
import { SCREEN_API, screenResultSchema } from "../../shared/screen-api";
import { suspendAgent } from "../../store/agents";
import { findApproval } from "../../store/approval-requests";
import { insertMail } from "../../store/mails";
import { insertService } from "../../store/services";
import { RateLimiter } from "../core/rate-limiter";
import { OPERATIONS } from "../core/registry";
import { executeOperation } from "../core/run-operation";

describe("home and agent management operations", () => {
  it("registers a key agent that can call MCP tools, summarizes Home, and revokes cleanly", async () => {
    const out = await withDb(async (db) => {
      const t = await codeSetup(db);
      await t.userCall("connect_mail", { address: "me@gmail.example" });
      insertMail(
        db,
        mailRow({
          address_id: t.addressId,
          status: "quarantined",
          quarantine_reason: "paused_address",
        }),
      );

      // Register a new key-based agent.
      const reg = await t.userCall("register_agent", { name: "  Muse-Key  " });
      if (reg.kind !== "result") throw new Error("expected result");
      screenResultSchema("register_agent").parse(reg.result);
      expect(reg.result.message_id).toBe("I06");
      const data = SCREEN_API.register_agent.output.parse(reg.result.data);

      // The issued key authenticates over MCP immediately.
      const mcpDeps = {
        db,
        clock: t.clock,
        rateLimiter: new RateLimiter(t.clock),
        operations: OPERATIONS,
        config: {
          address_domain: TEST_ADDRESS_DOMAIN,
          encryption_key: TEST_ENCRYPTION_KEY,
        },
        waiter: new FakeWaiter(t.clock),
      };
      const mcpOk = await executeOperation(mcpDeps, {
        channel: "mcp",
        credential: { method: "key", key: data.key },
        operation: "list_my_logs",
        input: {},
      });
      expect(mcpOk).toMatchObject({ kind: "result", result: { status: "ok" } });

      // Connected personal address view rule was created automatically.
      const detail = await t.userCall("get_agent", { agent_id: data.agent_id });
      if (detail.kind !== "result") throw new Error("expected detail");
      screenResultSchema("get_agent").parse(detail.result);
      const detailData = SCREEN_API.get_agent.output.parse(detail.result.data);
      expect(detailData.name).toBe("Muse-Key");
      expect(detailData.view_rules).toHaveLength(1);
      expect(detailData.view_rules[0]?.origin).toBe("connected");

      // Suspend the original agent so W05 appears on Home summary, and resume it.
      suspendAgent(db, t.agent.id, "anomaly");
      const summary = await t.userCall("get_home_summary", {});
      if (summary.kind !== "result") throw new Error("expected summary");
      screenResultSchema("get_home_summary").parse(summary.result);
      const summaryData = SCREEN_API.get_home_summary.output.parse(
        summary.result.data,
      );
      expect(summaryData.quarantined_count).toBe(1);
      // W01: no notification target has been added yet.
      expect(summaryData.warnings).toEqual([
        { id: "W01" },
        { id: "W05", agent_id: t.agent.id, agent_name: t.agent.name },
      ]);
      const mainSummary = summaryData.agents.find(
        (a) => a.agent_id === t.agent.id,
      );
      const keySummary = summaryData.agents.find(
        (a) => a.agent_id === data.agent_id,
      );
      expect(mainSummary?.addresses).toHaveLength(1);
      expect(["create_address", "register_service"]).toContain(
        mainSummary?.last_activity?.operation,
      );
      expect(keySummary?.addresses).toEqual([]);
      expect(keySummary?.last_activity?.operation).toBe("list_my_logs");
      expect(keySummary?.last_activity?.result).toBe("ok");

      const resumed = await t.userCall("resume_agent", {
        agent_id: t.agent.id,
      });
      expect(resumed).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I19" },
      });

      // Create a pending approval for t.agent, then revoke it and verify cancellation.
      await t.agentCall("register_service", {
        service: "Example",
        address_id: t.addressId,
        sender_domains: ["example.com", "extra.example.net"],
        request_key: "key-pending-revoke",
      });
      const approvalId = onlyApprovalId(db);
      const revoked = await t.userCall("revoke_agent", {
        agent_id: t.agent.id,
      });
      expect(revoked).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });
      const approvalAfter = findApproval(db, approvalId);

      // Revoking the key agent invalidates its key immediately.
      await t.userCall("revoke_agent", { agent_id: data.agent_id });
      const mcpRevoked = await executeOperation(mcpDeps, {
        channel: "mcp",
        credential: { method: "key", key: data.key },
        operation: "list_my_logs",
        input: {},
      });

      return { approvalAfter, mcpRevoked };
    });

    expect(out.approvalAfter?.status).toBe("cancelled");
    expect(out.mcpRevoked).toEqual({ kind: "unauthorized" });
  });

  it("pauses an agent for the user without a Home warning, and resumes it", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const paused = await t.userCall("pause_agent", { agent_id: t.agent.id });
      expect(paused).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I18" },
      });

      const call = await t.agentCall("list_mails", {});
      expect(call).toMatchObject({ result: { status: "suspended" } });

      const summary = await t.userCall("get_home_summary", {});
      if (summary.kind !== "result") throw new Error("expected summary");
      const data = SCREEN_API.get_home_summary.output.parse(
        summary.result.data,
      );
      expect(data.warnings.some((w) => w.id === "W05")).toBe(false);
      expect(data.agents.find((a) => a.agent_id === t.agent.id)).toMatchObject({
        status: "suspended",
        suspended_reason: "user",
      });

      // Only an active agent can be paused.
      const again = await t.userCall("pause_agent", { agent_id: t.agent.id });
      expect(again).toMatchObject({ result: { status: "not_found" } });

      const resumed = await t.userCall("resume_agent", {
        agent_id: t.agent.id,
      });
      expect(resumed).toMatchObject({
        result: { status: "ok", message_id: "I19" },
      });
      const after = await t.agentCall("list_mails", {});
      expect(after).toMatchObject({ result: { status: "ok" } });
    });
  });

  it("takes only a revoked agent off the home list, and puts it back", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const homeIds = async () => {
        const summary = await t.userCall("get_home_summary", {});
        if (summary.kind !== "result") throw new Error("expected summary");
        return SCREEN_API.get_home_summary.output
          .parse(summary.result.data)
          .agents.map((a) => a.agent_id);
      };

      const early = await t.userCall("hide_agent", { agent_id: t.agent.id });
      expect(early).toMatchObject({ result: { status: "not_found" } });

      await t.userCall("revoke_agent", { agent_id: t.agent.id });
      const hidden = await t.userCall("hide_agent", { agent_id: t.agent.id });
      expect(hidden).toMatchObject({ result: { status: "ok" } });
      expect(await homeIds()).not.toContain(t.agent.id);
      // The agent still opens, so the history can show its name.
      const detail = await t.userCall("get_agent", { agent_id: t.agent.id });
      expect(detail).toMatchObject({ result: { status: "ok" } });

      const back = await t.userCall("unhide_agent", { agent_id: t.agent.id });
      expect(back).toMatchObject({ result: { status: "ok" } });
      expect(await homeIds()).toContain(t.agent.id);
    });
  });

  it("renames an agent and updates stage 5 permissions", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const svcId = newId(ServiceId);
      insertService(db, {
        id: svcId,
        name: "GitHub",
        created_at: t.clock.now(),
      });

      const renamed = await t.userCall("rename_agent", {
        agent_id: t.agent.id,
        name: "Muse-Main",
      });
      expect(renamed).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });

      const added = await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "view_rule",
        action: "add",
        value: { sender: "News@Example.COM", mail_kind: "notice" },
      });
      if (added.kind !== "result") throw new Error("expected add result");
      screenResultSchema("change_agent_permission").parse(added.result);
      const addData = SCREEN_API.change_agent_permission.output.parse(
        added.result.data,
      );
      const ruleId = addData?.rule_id;
      expect(ruleId).toBeDefined();

      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "auth_mails",
        action: "set",
        value: { mode: "shown" },
      });
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "links",
        action: "set",
        value: { mode: "all" },
      });
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "confirm",
        action: "set",
        value: { service_id: svcId, mode: "none" },
      });

      const detail = await t.userCall("get_agent", { agent_id: t.agent.id });
      if (detail.kind !== "result") throw new Error("expected detail");
      screenResultSchema("get_agent").parse(detail.result);
      const detailData = SCREEN_API.get_agent.output.parse(detail.result.data);
      expect(detailData.name).toBe("Muse-Main");
      expect(detailData.auth_mails).toBe("shown");
      expect(detailData.links).toBe("all");
      expect(detailData.confirm_settings).toContainEqual({
        service_id: svcId,
        service: "GitHub",
        mode: "none",
      });
      expect(
        detailData.view_rules.some(
          (r) => r.rule_id === ruleId && r.sender === "news@example.com",
        ),
      ).toBe(true);

      if (ruleId !== undefined) {
        const removed = await t.userCall("change_agent_permission", {
          agent_id: t.agent.id,
          item: "view_rule",
          action: "remove",
          value: { rule_id: ruleId },
        });
        expect(removed).toMatchObject({
          kind: "result",
          result: { status: "ok", message_id: "I05" },
        });
      }

      // Stage 6 sending settings: send_rule add/remove, daily_send_limit, send_attachment.
      const addedSendRule = await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "send_rule",
        action: "add",
        value: { scope: "dedicated", recipient: "  @Partner.Example " },
      });
      if (addedSendRule.kind !== "result")
        throw new Error("expected send rule result");
      const sendRuleId = SCREEN_API.change_agent_permission.output.parse(
        addedSendRule.result.data,
      )?.rule_id;
      expect(sendRuleId).toMatch(/^sr_/);

      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "daily_send_limit",
        action: "set",
        value: { limit: 75 },
      });
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "send_attachment",
        action: "set",
        value: { mode: "within_range" },
      });

      const afterSend = await t.userCall("get_agent", {
        agent_id: t.agent.id,
      });
      if (afterSend.kind !== "result") throw new Error("expected detail");
      const sendDetail = SCREEN_API.get_agent.output.parse(
        afterSend.result.data,
      );
      expect(sendDetail.daily_send_limit).toBe(75);
      expect(sendDetail.send_attachment).toBe("within_range");
      expect(sendDetail.send_rules).toContainEqual({
        rule_id: sendRuleId,
        scope: "dedicated",
        address_id: null,
        recipient: "@partner.example",
      });

      if (sendRuleId !== undefined) {
        const removedSend = await t.userCall("change_agent_permission", {
          agent_id: t.agent.id,
          item: "send_rule",
          action: "remove",
          value: { rule_id: sendRuleId },
        });
        expect(removedSend).toMatchObject({
          kind: "result",
          result: { status: "ok", message_id: "I05" },
        });
      }
    });
  });

  it("sets emoji, validates image magic bytes, and resets custom agent avatars", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);

      // Set built-in provider avatar.
      const providerRes = await t.userCall("set_agent_avatar", {
        agent_id: t.agent.id,
        avatar: { kind: "provider", provider: "cursor" },
      });
      expect(providerRes).toMatchObject({
        kind: "result",
        result: {
          status: "ok",
          message_id: "I05",
          data: { avatar: { kind: "provider", provider: "cursor" } },
        },
      });

      // Set emoji + palette color avatar.
      const emojiRes = await t.userCall("set_agent_avatar", {
        agent_id: t.agent.id,
        avatar: { kind: "emoji", emoji: "🤖", color: "mint" },
      });
      expect(emojiRes).toMatchObject({
        kind: "result",
        result: {
          status: "ok",
          message_id: "I05",
          data: { avatar: { kind: "emoji", emoji: "🤖", color: "mint" } },
        },
      });

      // Reflected in get_agent and get_home_summary.
      const detailRes = await t.userCall("get_agent", { agent_id: t.agent.id });
      if (detailRes.kind !== "result") throw new Error("expected detail");
      expect(
        SCREEN_API.get_agent.output.parse(detailRes.result.data).avatar,
      ).toEqual({
        kind: "emoji",
        emoji: "🤖",
        color: "mint",
      });

      const homeRes = await t.userCall("get_home_summary", {});
      if (homeRes.kind !== "result") throw new Error("expected summary");
      expect(
        SCREEN_API.get_home_summary.output
          .parse(homeRes.result.data)
          .agents.find((a) => a.agent_id === t.agent.id)?.avatar,
      ).toEqual({ kind: "emoji", emoji: "🤖", color: "mint" });

      // Rejects spoofed bytes whose magic header does not match image/png.
      const badImg = await t.userCall("set_agent_avatar", {
        agent_id: t.agent.id,
        avatar: {
          kind: "image",
          mime: "image/png",
          data_base64: btoa("not-a-real-png"),
        },
      });
      expect(badImg).toMatchObject({
        kind: "result",
        result: { status: "invalid_input" },
      });

      // Accepts a valid PNG header and exposes a same-origin /api/avatars/{id}?v=... URL.
      const validPngHeader = btoa(
        String.fromCharCode(
          0x89,
          0x50,
          0x4e,
          0x47,
          0x0d,
          0x0a,
          0x1a,
          0x0a,
          0x00,
        ),
      );
      const okImg = await t.userCall("set_agent_avatar", {
        agent_id: t.agent.id,
        avatar: {
          kind: "image",
          mime: "image/png",
          data_base64: validPngHeader,
        },
      });
      if (okImg.kind !== "result") throw new Error("expected image result");
      const imgData = SCREEN_API.set_agent_avatar.output.parse(
        okImg.result.data,
      );
      expect(imgData.avatar?.kind).toBe("image");
      if (imgData.avatar?.kind === "image") {
        expect(imgData.avatar.url).toMatch(
          new RegExp(`^/api/avatars/${t.agent.id}\\?v=\\d+$`),
        );
      }

      // Reset to null returns default avatar.
      const resetRes = await t.userCall("set_agent_avatar", {
        agent_id: t.agent.id,
        avatar: null,
      });
      expect(resetRes).toMatchObject({
        kind: "result",
        result: { status: "ok", data: { avatar: null } },
      });
    });
  });

  it("refuses agent callers on all human-only home and agent operations", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const ops = [
        "get_home_summary",
        "register_agent",
        "get_agent",
        "rename_agent",
        "set_agent_avatar",
        "revoke_agent",
        "hide_agent",
        "unhide_agent",
        "pause_agent",
        "resume_agent",
        "change_agent_permission",
      ] as const;
      for (const op of ops) {
        const res = await t.agentCall(op, {});
        expect(res).toMatchObject({ result: { status: "not_available" } });
      }
    });
  });
});
