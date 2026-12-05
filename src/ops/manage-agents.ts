// Human-only agent management operations for Home (S10) and Agent Detail (S03):
// register_agent (key issuance), get_agent, rename_agent, revoke_agent,
// resume_agent, and change_agent_permission (stage 5 permissions only).
// See docs/04_design/01_external/04_crud.md「2-3. 権限と設定」 and
// docs/04_design/02_internal/04_screen_detail.md「3-7. S03 エージェント」
import { DEFAULT_DAILY_SEND_LIMIT } from "../shared/config";
import { sha256Hex } from "../shared/crypto";
import {
  AgentId,
  AuditLogId,
  CredentialId,
  SendRuleId,
  ViewRuleId,
  newId,
  randomPart,
} from "../shared/ids";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../shared/screen-api";
import { toIso } from "../shared/time";
import { findAddress } from "../store/addresses";
import { grantPersonalAddressesToNewAgent } from "./connected-view-rules";
import {
  credentialMethodOf,
  deleteCredentialsByAgent,
  insertCredential,
} from "../store/agent-credentials";
import {
  findAgent,
  insertAgent,
  renameAgent as renameAgentRow,
  resumeAgent as resumeAgentRow,
  revokeAgent as revokeAgentRow,
  setAgentAuthMails,
  setAgentDailySendLimit,
  setAgentLinks,
  setAgentSendAttachment,
} from "../store/agents";
import {
  decideApproval,
  listPendingApprovalsByAgent,
} from "../store/approval-requests";
import { insertAuditLog } from "../store/audit-logs";
import {
  listConfirmSettingsForAgent,
  upsertConfirmSetting,
} from "../store/confirm-settings";
import {
  deleteSendRule,
  findSendRule,
  insertSendRule,
  listSendRules,
} from "../store/send-rules";
import {
  listPersonalSendersForAgent,
  stopPersonalSender,
} from "../store/personal-senders";
import { findService } from "../store/services";
import {
  deleteViewRule,
  findViewRule,
  insertViewRule,
  listViewRulesByAgent,
} from "../store/view-rules";
import { ENDED_RESULTS, endWaits } from "./approvals";
import type { OperationContext, OperationDefinition } from "./operation";

const AGENT_KEY_PREFIX = "lbk_";
const AGENT_KEY_RANDOM_LENGTH = 40;

type PreparedKey = { key: string; keyHash: string };

export function recordUserSetting(
  ctx: OperationContext,
  agentId: AgentId,
  result: string,
): void {
  insertAuditLog(ctx.db, {
    id: newId(AuditLogId),
    at: ctx.now,
    actor: "user",
    agent_id: agentId,
    action: "setting_changed",
    operation: null,
    result,
    target_id: agentId,
  });
}

export const registerAgent: OperationDefinition<
  ParsedScreenInput<"register_agent">,
  ScreenOutput<"register_agent">,
  PreparedKey
> = {
  name: "register_agent",
  actors: ["user"],
  input: SCREEN_API.register_agent.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  async prepare(): Promise<PreparedKey> {
    const key = AGENT_KEY_PREFIX + randomPart(AGENT_KEY_RANDOM_LENGTH);
    return { key, keyHash: await sha256Hex(key) };
  },
  run(ctx, input, prepared) {
    const agentId = newId(AgentId);
    insertAgent(ctx.db, {
      id: agentId,
      name: input.name,
      status: "active",
      suspended_reason: null,
      links: "verified_only",
      auth_mails: "hidden",
      daily_send_limit: DEFAULT_DAILY_SEND_LIMIT,
      send_attachment: "always",
      last_used_at: null,
      created_at: ctx.now,
      revoked_at: null,
    });
    insertCredential(ctx.db, {
      id: newId(CredentialId),
      agent_id: agentId,
      method: "key",
      key_hash: prepared.keyHash,
      oauth_client_id: null,
      created_at: ctx.now,
    });
    grantPersonalAddressesToNewAgent(ctx.db, agentId, ctx.now);
    recordUserSetting(ctx, agentId, "agent_registered");
    return {
      status: "ok",
      data: { agent_id: agentId, key: prepared.key },
      message_id: "I06",
    };
  },
  // Never store the one-time connection key in request_keys.
  storedResult: (result) => ({
    status: result.status,
    message_id: result.message_id,
  }),
};

export const getAgent: OperationDefinition<
  ParsedScreenInput<"get_agent">,
  ScreenOutput<"get_agent">
> = {
  name: "get_agent",
  actors: ["user"],
  input: SCREEN_API.get_agent.input,
  writes: false,
  tier: () => 3,
  inScope: (ctx, input) => findAgent(ctx.db, input.agent_id) !== null,
  run(ctx, input) {
    const agent = findAgent(ctx.db, input.agent_id);
    if (agent === null) return { status: "not_found", message_id: "A07" };
    const viewRules = listViewRulesByAgent(ctx.db, agent.id).map((rule) => ({
      rule_id: rule.id,
      address_id: rule.address_id,
      address:
        rule.address_id === null
          ? null
          : (findAddress(ctx.db, rule.address_id)?.address ?? null),
      sender: rule.sender,
      service_id: rule.service_id,
      service:
        rule.service_id === null
          ? null
          : (findService(ctx.db, rule.service_id)?.name ?? null),
      mail_kind: rule.mail_kind,
      origin: rule.origin,
    }));
    return {
      status: "ok",
      data: {
        agent_id: agent.id,
        name: agent.name,
        status: agent.status,
        suspended_reason: agent.suspended_reason,
        credential_method: credentialMethodOf(ctx.db, agent.id),
        last_used_at:
          agent.last_used_at === null ? null : toIso(agent.last_used_at),
        created_at: toIso(agent.created_at),
        auth_mails: agent.auth_mails,
        links: agent.links,
        view_rules: viewRules,
        confirm_settings: listConfirmSettingsForAgent(ctx.db, agent.id),
        send_rules: listSendRules(ctx.db, agent.id).map((rule) => ({
          rule_id: rule.id,
          scope: rule.scope,
          address_id: rule.address_id,
          recipient: rule.recipient,
        })),
        personal_senders: listPersonalSendersForAgent(ctx.db, agent.id),
        daily_send_limit: agent.daily_send_limit,
        send_attachment: agent.send_attachment,
      },
      message_id: "A23",
    };
  },
};

export const renameAgentOp: OperationDefinition<
  ParsedScreenInput<"rename_agent">,
  never
> = {
  name: "rename_agent",
  actors: ["user"],
  input: SCREEN_API.rename_agent.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) => findAgent(ctx.db, input.agent_id) !== null,
  run(ctx, input) {
    if (!renameAgentRow(ctx.db, input.agent_id, input.name)) {
      return { status: "not_found", message_id: "A07" };
    }
    recordUserSetting(ctx, input.agent_id, "agent_renamed");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const revokeAgentOp: OperationDefinition<
  ParsedScreenInput<"revoke_agent">,
  never
> = {
  name: "revoke_agent",
  actors: ["user"],
  input: SCREEN_API.revoke_agent.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const agent = findAgent(ctx.db, input.agent_id);
    return agent !== null && agent.status !== "revoked";
  },
  run(ctx, input) {
    if (!revokeAgentRow(ctx.db, input.agent_id, ctx.now)) {
      return { status: "not_found", message_id: "A07" };
    }
    deleteCredentialsByAgent(ctx.db, input.agent_id);
    for (const approval of listPendingApprovalsByAgent(
      ctx.db,
      input.agent_id,
    )) {
      if (decideApproval(ctx.db, approval.id, "cancelled", ctx.now)) {
        endWaits(ctx, approval, "cancelled", ENDED_RESULTS.cancelled);
      }
    }
    ctx.db.run(
      "UPDATE outgoing_mails SET status = 'cancelled' WHERE agent_id = ? AND status = 'waiting'",
      input.agent_id,
    );
    recordUserSetting(ctx, input.agent_id, "agent_revoked");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const resumeAgentOp: OperationDefinition<
  ParsedScreenInput<"resume_agent">,
  never
> = {
  name: "resume_agent",
  actors: ["user"],
  input: SCREEN_API.resume_agent.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    findAgent(ctx.db, input.agent_id)?.status === "suspended",
  run(ctx, input) {
    if (!resumeAgentRow(ctx.db, input.agent_id)) {
      return { status: "not_found", message_id: "A07" };
    }
    recordUserSetting(ctx, input.agent_id, "agent_resumed");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const changeAgentPermission: OperationDefinition<
  ParsedScreenInput<"change_agent_permission">,
  ScreenOutput<"change_agent_permission">
> = {
  name: "change_agent_permission",
  actors: ["user"],
  input: SCREEN_API.change_agent_permission.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const agent = findAgent(ctx.db, input.agent_id);
    if (agent === null || agent.status === "revoked") return false;
    if (input.item === "view_rule" && input.action === "add") {
      if (input.value.address_id !== undefined) {
        const addr = findAddress(ctx.db, input.value.address_id);
        if (addr === null || addr.status === "deleted") return false;
      }
      if (
        input.value.service_id !== undefined &&
        findService(ctx.db, input.value.service_id) === null
      ) {
        return false;
      }
    }
    if (input.item === "view_rule" && input.action === "remove") {
      return findViewRule(ctx.db, input.agent_id, input.value.rule_id) !== null;
    }
    if (input.item === "confirm") {
      return findService(ctx.db, input.value.service_id) !== null;
    }
    if (input.item === "send_rule" && input.action === "remove") {
      const rule = findSendRule(ctx.db, input.value.rule_id);
      return rule !== null && rule.agent_id === input.agent_id;
    }
    return true;
  },
  run(ctx, input) {
    if (input.item === "view_rule" && input.action === "add") {
      const ruleId = newId(ViewRuleId);
      insertViewRule(ctx.db, {
        id: ruleId,
        agent_id: input.agent_id,
        address_id: input.value.address_id ?? null,
        sender: input.value.sender ?? null,
        service_id: input.value.service_id ?? null,
        mail_kind: input.value.mail_kind ?? null,
        origin: "manual",
        origin_id: null,
        created_at: ctx.now,
      });
      recordUserSetting(ctx, input.agent_id, "view_rule_added");
      return { status: "ok", data: { rule_id: ruleId }, message_id: "I05" };
    }
    if (input.item === "view_rule" && input.action === "remove") {
      if (!deleteViewRule(ctx.db, input.agent_id, input.value.rule_id)) {
        return { status: "not_found", message_id: "A07" };
      }
      recordUserSetting(ctx, input.agent_id, "view_rule_removed");
      return { status: "ok", message_id: "I05" };
    }
    if (input.item === "send_rule" && input.action === "add") {
      const ruleId = newId(SendRuleId);
      insertSendRule(ctx.db, {
        id: ruleId,
        agent_id: input.agent_id,
        scope: input.value.scope,
        address_id: null,
        recipient: input.value.recipient,
        created_at: ctx.now,
      });
      recordUserSetting(ctx, input.agent_id, "send_rule_added");
      return { status: "ok", data: { rule_id: ruleId }, message_id: "I05" };
    }
    if (input.item === "send_rule" && input.action === "remove") {
      if (!deleteSendRule(ctx.db, input.agent_id, input.value.rule_id)) {
        return { status: "not_found", message_id: "A07" };
      }
      recordUserSetting(ctx, input.agent_id, "send_rule_removed");
      return { status: "ok", message_id: "I05" };
    }
    if (input.item === "personal_sender") {
      if (!stopPersonalSender(ctx.db, input.agent_id, input.value.address_id)) {
        return { status: "not_found", message_id: "A07" };
      }
      recordUserSetting(ctx, input.agent_id, "personal_sender_removed");
      return { status: "ok", message_id: "I05" };
    }
    if (input.item === "daily_send_limit") {
      setAgentDailySendLimit(ctx.db, input.agent_id, input.value.limit);
      recordUserSetting(ctx, input.agent_id, "daily_send_limit_changed");
      return { status: "ok", message_id: "I05" };
    }
    if (input.item === "send_attachment") {
      setAgentSendAttachment(ctx.db, input.agent_id, input.value.mode);
      recordUserSetting(ctx, input.agent_id, "send_attachment_changed");
      return { status: "ok", message_id: "I05" };
    }
    if (input.item === "auth_mails") {
      setAgentAuthMails(ctx.db, input.agent_id, input.value.mode);
      recordUserSetting(ctx, input.agent_id, "auth_mails_changed");
      return { status: "ok", message_id: "I05" };
    }
    if (input.item === "links") {
      setAgentLinks(ctx.db, input.agent_id, input.value.mode);
      recordUserSetting(ctx, input.agent_id, "links_changed");
      return { status: "ok", message_id: "I05" };
    }
    upsertConfirmSetting(ctx.db, {
      agent_id: input.agent_id,
      service_id: input.value.service_id,
      mode: input.value.mode,
    });
    recordUserSetting(ctx, input.agent_id, "confirm_changed");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};
