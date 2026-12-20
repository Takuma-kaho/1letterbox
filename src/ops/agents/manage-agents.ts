import { planHold } from "../../store/plan-pauses";
// Human-only agent management operations for Home (S10) and Agent Detail (S03):
// register_agent (key issuance), get_agent, rename_agent, revoke_agent,
// hide_agent, unhide_agent, pause_agent, resume_agent, and change_agent_permission (stage 5 permissions only).
// See docs/04_design/01_external/04_crud.md「2-3. 権限と設定」 and
// docs/04_design/02_internal/04_screen_detail.md「3-7. S03 エージェント」
import { filesFor } from "../../store/personal-files";
import {
  deleteAttachmentRule,
  listAttachmentRules,
  upsertAttachmentRule,
} from "../../store/attachment-rules";
import { z } from "zod";
import type { Clock } from "../../shared/clock";
import {
  AVATAR_COLORS,
  AVATAR_IMAGE_MIMES,
  AVATAR_PROVIDERS,
  type AvatarImageMime,
} from "../../shared/codes";
import {
  DEFAULT_DAILY_SEND_LIMIT,
  DEFAULT_SEND_ATTACHMENT,
} from "../../shared/config";
import { sha256Hex } from "../../shared/crypto";
import {
  AgentId,
  AuditLogId,
  CredentialId,
  SendRuleId,
  ViewRuleId,
  newId,
  randomPart,
} from "../../shared/ids";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenAgentAvatar,
  type ScreenOutput,
} from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import { findAddress } from "../../store/addresses";
import { grantPersonalAddressesToNewAgent } from "./connected-view-rules";
import {
  credentialMethodOf,
  oauthAppOf,
  deleteCredentialsByAgent,
  insertCredential,
} from "../../store/agent-credentials";
import {
  findAgent,
  insertAgent,
  listAgents,
  renameAgent as renameAgentRow,
  resumeAgent as resumeAgentRow,
  revokeAgent as revokeAgentRow,
  setAgentAuthMails,
  setAgentAvatar as setAgentAvatarRow,
  setAgentDailySendLimit,
  setAgentHidden,
  setAgentLinks,
  setAgentSendAttachment,
  suspendAgent as suspendAgentRow,
} from "../../store/agents";
import { insertAuditLog } from "../../store/audit-logs";
import {
  listConfirmSettingsForAgent,
  upsertConfirmSetting,
} from "../../store/confirm-settings";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";
import {
  avatarFileKey,
  deleteFiles,
  getFile,
  profileAvatarFileKey,
  putFile,
} from "../../store/files";
import {
  deleteSendRule,
  findSendRule,
  insertSendRule,
  listSendRules,
} from "../../store/send-rules";
import {
  listPersonalSendersForAgent,
  stopPersonalSender,
} from "../../store/personal-senders";
import { findService } from "../../store/services";
import { getUser } from "../../store/users";
import {
  deleteViewRule,
  findViewRule,
  insertViewRule,
  listViewRulesByAgent,
} from "../../store/view-rules";
import { cancelAgentRequests } from "../approvals/approvals";
import { checkSessionInStore } from "../auth/login";
import type { OperationContext, OperationDefinition } from "../core/operation";

const MAX_AVATAR_BYTES = 150 * 1024;

const StoredAgentAvatarSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("provider"),
    provider: z.enum(AVATAR_PROVIDERS),
  }),
  z.strictObject({
    kind: z.literal("emoji"),
    emoji: z.string().trim().min(1).max(16),
    color: z.enum(AVATAR_COLORS),
  }),
  z.strictObject({
    kind: z.literal("image"),
    mime: z.enum(AVATAR_IMAGE_MIMES),
    version: z.number().int().positive(),
  }),
]);
export type StoredAgentAvatar = z.infer<typeof StoredAgentAvatarSchema>;

export function parseStoredAgentAvatar(
  raw: string | null,
): StoredAgentAvatar | null {
  if (raw === null) return null;
  try {
    const parsed = StoredAgentAvatarSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function screenAgentAvatarOf(
  agentId: AgentId,
  raw: string | null,
): ScreenAgentAvatar | null {
  const stored = parseStoredAgentAvatar(raw);
  if (stored === null) return null;
  if (stored.kind === "provider") {
    return { kind: "provider", provider: stored.provider };
  }
  if (stored.kind === "emoji") {
    return { kind: "emoji", emoji: stored.emoji, color: stored.color };
  }
  return {
    kind: "image",
    url: `/api/avatars/${agentId}?v=${stored.version}`,
  };
}

export function decodeBase64Bytes(base64: string): Uint8Array | null {
  try {
    const binary = atob(base64);
    if (binary.length === 0 || binary.length > MAX_AVATAR_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function matchesImageMagic(
  bytes: Uint8Array,
  mime: AvatarImageMime,
): boolean {
  if (mime === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mime === "image/jpeg") {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

export type AvatarLookupOutcome =
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "ok"; mime: AvatarImageMime; key: string };

export type AvatarDownloadOutcome =
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "ok"; mime: AvatarImageMime; bytes: Uint8Array };

export async function findAvatarForSessionInStore(
  deps: { db: Db; clock: Clock },
  input: { session_token: string; agent_id: string },
): Promise<AvatarLookupOutcome> {
  if (!(await checkSessionInStore(deps, input.session_token))) {
    return { kind: "unauthorized" };
  }
  // The user's own icon is served from the same place as the agents'.
  if (input.agent_id === "profile") {
    const user = getUser(deps.db);
    const own = parseStoredAgentAvatar(user?.avatar ?? null);
    if (user === null || own === null || own.kind !== "image") {
      return { kind: "not_found" };
    }
    return { kind: "ok", mime: own.mime, key: profileAvatarFileKey(user.id) };
  }
  const parsedId = AgentId.safeParse(input.agent_id);
  if (!parsedId.success) return { kind: "not_found" };
  const agent = findAgent(deps.db, parsedId.data);
  if (agent === null) return { kind: "not_found" };
  const avatar = parseStoredAgentAvatar(agent.avatar);
  if (avatar === null || avatar.kind !== "image") {
    return { kind: "not_found" };
  }
  const user = getUser(deps.db);
  if (user === null) return { kind: "not_found" };
  return {
    kind: "ok",
    mime: avatar.mime,
    key: avatarFileKey(user.id, agent.id),
  };
}

export async function downloadAvatar(
  env: Env,
  input: { session_token: string | null; agent_id: string },
): Promise<AvatarDownloadOutcome> {
  if (input.session_token === null) return { kind: "unauthorized" };
  const lookup = await getDataStore(env).findAvatarForSession({
    session_token: input.session_token,
    agent_id: input.agent_id,
  });
  if (lookup.kind !== "ok") return lookup;
  const bytes = await getFile(filesFor(env), lookup.key);
  if (bytes === null) return { kind: "not_found" };
  return { kind: "ok", mime: lookup.mime, bytes };
}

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
    if (
      ctx.limits.edition === "hosted" &&
      ctx.limits.limits.agents !== null &&
      listAgents(ctx.db).filter((a) => a.status !== "revoked").length >=
        ctx.limits.limits.agents
    )
      return { status: "not_available", message_id: "A18" };
    const agentId = newId(AgentId);
    insertAgent(ctx.db, {
      id: agentId,
      name: input.name,
      status: "active",
      suspended_reason: null,
      links: "verified_only",
      auth_mails: "hidden",
      daily_send_limit: DEFAULT_DAILY_SEND_LIMIT,
      send_attachment: DEFAULT_SEND_ATTACHMENT,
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
      app_name: null,
      app_key: null,
      consent_hash: null,
      created_at: ctx.now,
    });
    if (ctx.limits.edition === "self-hosted")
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
  async prepare(_config, raw, db) {
    if (!db?.mail) return;
    const input = SCREEN_API.get_agent.input.safeParse(raw);
    if (input.success) await db.mail.rules.prepareList(db, input.data.agent_id);
  },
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
    const method = credentialMethodOf(ctx.db, agent.id);
    return {
      status: "ok",
      data: {
        agent_id: agent.id,
        name: agent.name,
        avatar: screenAgentAvatarOf(agent.id, agent.avatar),
        status: agent.status,
        suspended_reason: agent.suspended_reason,
        ...planHold(ctx, agent.id),
        credential_method: method,
        app_name:
          method === "oauth"
            ? (oauthAppOf(ctx.db, agent.id)?.app_name ?? null)
            : null,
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
        attachment_rules: listAttachmentRules(ctx.db, agent.id).map((rule) => ({
          sender: rule.sender,
          mode: rule.mode,
        })),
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

type PreparedAvatar =
  | { kind: "clear"; agentId: AgentId }
  | { kind: "image"; agentId: AgentId; bytes: Uint8Array }
  | { kind: "invalid" };

export const setAgentAvatarOp: OperationDefinition<
  ParsedScreenInput<"set_agent_avatar">,
  ScreenOutput<"set_agent_avatar">,
  PreparedAvatar
> = {
  name: "set_agent_avatar",
  actors: ["user"],
  input: SCREEN_API.set_agent_avatar.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) => {
    const agent = findAgent(ctx.db, input.agent_id);
    return agent !== null && agent.status !== "revoked";
  },
  prepare(_config, rawInput): Promise<PreparedAvatar> {
    const parsed = SCREEN_API.set_agent_avatar.input.safeParse(rawInput);
    if (!parsed.success) return Promise.resolve({ kind: "invalid" });
    const { agent_id, avatar } = parsed.data;
    if (
      avatar === null ||
      avatar.kind === "emoji" ||
      avatar.kind === "provider"
    ) {
      return Promise.resolve({ kind: "clear", agentId: agent_id });
    }
    const bytes = decodeBase64Bytes(avatar.data_base64);
    if (bytes === null || !matchesImageMagic(bytes, avatar.mime)) {
      return Promise.resolve({ kind: "invalid" });
    }
    return Promise.resolve({ kind: "image", agentId: agent_id, bytes });
  },
  run(ctx, input, prepared) {
    if (input.avatar?.kind === "image" && prepared.kind !== "image") {
      return { status: "invalid_input", message_id: "A05" };
    }
    let storedRaw: string | null = null;
    if (input.avatar !== null) {
      storedRaw =
        input.avatar.kind === "provider"
          ? JSON.stringify({
              kind: "provider",
              provider: input.avatar.provider,
            })
          : input.avatar.kind === "emoji"
            ? JSON.stringify({
                kind: "emoji",
                emoji: input.avatar.emoji,
                color: input.avatar.color,
              })
            : JSON.stringify({
                kind: "image",
                mime: input.avatar.mime,
                version: ctx.now,
              });
    }
    if (!setAgentAvatarRow(ctx.db, input.agent_id, storedRaw)) {
      return { status: "not_found", message_id: "A07" };
    }
    recordUserSetting(ctx, input.agent_id, "agent_avatar_changed");
    return {
      status: "ok",
      data: { avatar: screenAgentAvatarOf(input.agent_id, storedRaw) },
      message_id: "I05",
    };
  },
  async afterCommit(env, step, prepared) {
    if ("waiting" in step || step.status !== "ok") return step;
    const files = env.config.files;
    if (files === undefined || prepared.kind === "invalid") return step;
    const userId = env.commit((ctx) => getUser(ctx.db)?.id ?? null);
    if (userId === null) return step;
    const key = avatarFileKey(userId, prepared.agentId);
    if (prepared.kind === "image") {
      await putFile(files, key, toArrayBuffer(prepared.bytes));
    } else {
      await deleteFiles(files, [key]);
    }
    return step;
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
    cancelAgentRequests(ctx, input.agent_id);
    recordUserSetting(ctx, input.agent_id, "agent_revoked");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

/**
 * Take a revoked agent off the home list (hide_agent), or put it back
 * (unhide_agent, the toast's undo). The agent row stays, so the history still
 * shows its name.
 */
function agentVisibilityOp(
  name: "hide_agent" | "unhide_agent",
): OperationDefinition<ParsedScreenInput<"hide_agent">, never> {
  const hide = name === "hide_agent";
  return {
    name,
    actors: ["user"],
    input: SCREEN_API[name].input,
    writes: true,
    tier: () => 3,
    inScope: (ctx, input) =>
      findAgent(ctx.db, input.agent_id)?.status === "revoked",
    run(ctx, input) {
      if (!setAgentHidden(ctx.db, input.agent_id, hide ? ctx.now : null)) {
        return { status: "not_found", message_id: "A07" };
      }
      recordUserSetting(
        ctx,
        input.agent_id,
        hide ? "agent_hidden" : "agent_unhidden",
      );
      return { status: "ok", message_id: "I05" };
    },
    storedResult: (result) => result,
  };
}

export const hideAgentOp = agentVisibilityOp("hide_agent");
export const unhideAgentOp = agentVisibilityOp("unhide_agent");

/**
 * The user stops an agent for a while, without the irreversible revoke.
 * Every call from the agent gets `suspended` until the user resumes it. No
 * notice or warning is sent, since the user did it.
 */
export const pauseAgentOp: OperationDefinition<
  ParsedScreenInput<"pause_agent">,
  never
> = {
  name: "pause_agent",
  actors: ["user"],
  input: SCREEN_API.pause_agent.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    findAgent(ctx.db, input.agent_id)?.status === "active",
  run(ctx, input) {
    if (!suspendAgentRow(ctx.db, input.agent_id, "user")) {
      return { status: "not_found", message_id: "A07" };
    }
    recordUserSetting(ctx, input.agent_id, "agent_paused");
    return { status: "ok", message_id: "I18" };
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
    if (
      planHold(ctx, input.agent_id).plan_hold ||
      !resumeAgentRow(ctx.db, input.agent_id)
    ) {
      return { status: "not_found", message_id: "A07" };
    }
    recordUserSetting(ctx, input.agent_id, "agent_resumed");
    return { status: "ok", message_id: "I19" };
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
  async prepare(_config, raw, db) {
    if (!db?.mail) return;
    const input = SCREEN_API.change_agent_permission.input.safeParse(raw);
    if (input.success && input.data.item === "attachment")
      await db.mail.rules.prepareChoice(
        input.data.agent_id,
        input.data.value.sender,
      );
  },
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
    if (input.item === "personal_access") {
      const address = findAddress(ctx.db, input.value.address_id);
      if (
        !address ||
        address.kind !== "personal" ||
        address.status === "deleted"
      )
        return { status: "not_found", message_id: "A07" };
      for (const rule of listViewRulesByAgent(ctx.db, input.agent_id)) {
        if (rule.address_id !== address.id) continue;
        deleteViewRule(ctx.db, input.agent_id, rule.id);
        recordUserSetting(ctx, input.agent_id, "view_rule_removed");
      }
      if (stopPersonalSender(ctx.db, input.agent_id, address.id))
        recordUserSetting(ctx, input.agent_id, "personal_sender_removed");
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
    if (input.item === "attachment") {
      if (input.action === "remove") {
        if (!deleteAttachmentRule(ctx.db, input.agent_id, input.value.sender))
          return { status: "not_found", message_id: "A07" };
      } else {
        upsertAttachmentRule(
          ctx.db,
          {
            agent_id: input.agent_id,
            sender: input.value.sender,
            mode: input.value.mode,
          },
          ctx.now,
        );
      }
      recordUserSetting(ctx, input.agent_id, "attachment_rule_changed");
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
