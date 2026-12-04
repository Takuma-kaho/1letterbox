// Input and output shapes for the stage 5 screen API (/api/ops/{operation}):
// home, approvals, and agent management. Address and mail screen contracts
// come in the next PR.
// Keeping these in shared lets both web/ (which may only import shared) and
// src/ops/ validate against one single source of truth. Operations where the
// screen needs an explicit agent_id (such as change_agent_permission) use a
// separate user-only name so MCP tool schemas stay clean for agents.
// See docs/04_design/02_internal/04_screen_detail.md「2-3. 人間だけの操作の名前」 and
// 「3. 画面ごと」
import { z } from "zod";
import {
  AGENT_STATUSES,
  APPROVAL_KINDS,
  AUTH_MAIL_MODES,
  CONFIRM_MODES,
  CREDENTIAL_METHODS,
  ERROR_STATUSES,
  LINK_MODES,
  MAIL_KINDS,
  RESULT_STATUSES,
  SUSPENDED_REASONS,
  TOOL_NAMES,
  VIEW_RULE_ORIGINS,
} from "./codes";
import {
  AddressId,
  AgentId,
  ApprovalId,
  ServiceId,
  ViewRuleId,
  WaitId,
} from "./ids";
import {
  isAgentMessageId,
  SCREEN_MESSAGE_IDS,
  type AgentMessageId,
} from "./messages";

/** The key an agent sets on each write call, so a repeated call runs once. */
export const RequestKey = z.string().min(8).max(100);

/** Agent display name (1 to 50 characters after trimming). */
export const AgentNameInput = z.string().trim().min(1).max(50);

/** Normalised email address or sender string. */
export const NormalisedSender = z
  .string()
  .trim()
  .min(1)
  .max(320)
  .transform((text) => text.toLowerCase());

/** ISO 8601 UTC timestamp string returned in operation outputs. */
export const IsoDateTime = z.iso.datetime();

const MessageIdSchema = z.union([
  z.enum(SCREEN_MESSAGE_IDS),
  z.custom<AgentMessageId>(
    (value) => typeof value === "string" && isAgentMessageId(value),
  ),
]);

const EmptyData = z.undefined();

// ---------------------------------------------------------------------------
// Shared output items (home, approvals, agent detail)
// ---------------------------------------------------------------------------

/** One waiting approval request shown on Home or in the Approval popup (S04). */
export const ApprovalItemSchema = z.strictObject({
  approval_id: ApprovalId,
  agent_name: z.string(),
  kind: z.enum(APPROVAL_KINDS),
  /** The service, or the sender's domain when the service is not known. */
  service: z.string().nullable(),
  address: z.string().nullable(),
  /** For a code: whether its sender was verified. */
  sender_verified: z.boolean().nullable(),
  operation: z.enum(TOOL_NAMES).nullable(),
  /** What the operation would do: its input, without request_key. */
  details: z.array(z.strictObject({ name: z.string(), value: z.string() })),
  expires_at: IsoDateTime,
});
export type ApprovalItem = z.infer<typeof ApprovalItemSchema>;

/** Warnings evaluated live in stage 5 (W05: a suspended agent exists). */
export const HomeWarningSchema = z.strictObject({
  id: z.literal("W05"),
  agent_id: AgentId,
  agent_name: z.string(),
});
export type HomeWarning = z.infer<typeof HomeWarningSchema>;

/** One agent card on the Home screen (S10). */
export const AgentSummarySchema = z.strictObject({
  agent_id: AgentId,
  name: z.string(),
  status: z.enum(AGENT_STATUSES),
  suspended_reason: z.enum(SUSPENDED_REASONS).nullable(),
  credential_method: z.enum(CREDENTIAL_METHODS),
  address_count: z.number().int().nonnegative(),
  pending_approval_count: z.number().int().nonnegative(),
  last_used_at: IsoDateTime.nullable(),
  created_at: IsoDateTime,
});
export type AgentSummary = z.infer<typeof AgentSummarySchema>;

/** One view rule row shown in the Agent Detail popup (S03). */
export const ScreenViewRuleSchema = z.strictObject({
  rule_id: ViewRuleId,
  address_id: AddressId.nullable(),
  address: z.string().nullable(),
  sender: z.string().nullable(),
  service_id: ServiceId.nullable(),
  service: z.string().nullable(),
  mail_kind: z.enum(MAIL_KINDS).nullable(),
  origin: z.enum(VIEW_RULE_ORIGINS),
});
export type ScreenViewRule = z.infer<typeof ScreenViewRuleSchema>;

/** Per-service code confirmation mode in the Agent Detail popup (S03). */
export const ScreenConfirmSettingSchema = z.strictObject({
  service_id: ServiceId,
  service: z.string(),
  mode: z.enum(CONFIRM_MODES),
});
export type ScreenConfirmSetting = z.infer<typeof ScreenConfirmSettingSchema>;

// ---------------------------------------------------------------------------
// Stage 5 agent permission change inputs (S03, human-only)
// ---------------------------------------------------------------------------

const ViewRuleConditionValue = z
  .strictObject({
    address_id: AddressId.optional(),
    sender: NormalisedSender.optional(),
    service_id: ServiceId.optional(),
    mail_kind: z.enum(MAIL_KINDS).optional(),
  })
  .refine(
    (v) =>
      v.address_id !== undefined ||
      v.sender !== undefined ||
      v.service_id !== undefined ||
      v.mail_kind !== undefined,
    { message: "At least one view rule condition is required." },
  );

export const ChangeAgentPermissionInput = z.union([
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("view_rule"),
    action: z.literal("add"),
    value: ViewRuleConditionValue,
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("view_rule"),
    action: z.literal("remove"),
    value: z.strictObject({ rule_id: ViewRuleId }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("auth_mails"),
    action: z.literal("set"),
    value: z.strictObject({ mode: z.enum(AUTH_MAIL_MODES) }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("links"),
    action: z.literal("set"),
    value: z.strictObject({ mode: z.enum(LINK_MODES) }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("confirm"),
    action: z.literal("set"),
    value: z.strictObject({
      service_id: ServiceId,
      mode: z.enum(CONFIRM_MODES),
    }),
  }),
]);

// ---------------------------------------------------------------------------
// Screen operation contracts: home, approvals, and agents
// ---------------------------------------------------------------------------

const ApprovalDecisionInput = z.strictObject({ approval_id: ApprovalId });

export const SCREEN_API = {
  // Home & approvals
  get_home_summary: {
    input: z.strictObject({}),
    output: z.strictObject({
      pending_approval_count: z.number().int().nonnegative(),
      quarantined_count: z.number().int().nonnegative(),
      warnings: z.array(HomeWarningSchema),
      approvals: z.array(ApprovalItemSchema),
      agents: z.array(AgentSummarySchema),
    }),
  },
  list_approvals: {
    input: z.strictObject({ about: ApprovalId.optional() }),
    output: z.strictObject({
      approvals: z.array(ApprovalItemSchema),
      about_agent: z.string().nullable(),
    }),
  },
  approve: {
    input: ApprovalDecisionInput,
    output: EmptyData,
  },
  reject: {
    input: ApprovalDecisionInput,
    output: EmptyData,
  },

  // Agents & stage 5 permissions (key registration only; OAuth registers on /oauth/authorize)
  register_agent: {
    input: z.strictObject({ name: AgentNameInput }),
    output: z.strictObject({ agent_id: AgentId, key: z.string().min(1) }),
  },
  get_agent: {
    input: z.strictObject({ agent_id: AgentId }),
    output: z.strictObject({
      agent_id: AgentId,
      name: z.string(),
      status: z.enum(AGENT_STATUSES),
      suspended_reason: z.enum(SUSPENDED_REASONS).nullable(),
      credential_method: z.enum(CREDENTIAL_METHODS),
      last_used_at: IsoDateTime.nullable(),
      created_at: IsoDateTime,
      auth_mails: z.enum(AUTH_MAIL_MODES),
      links: z.enum(LINK_MODES),
      view_rules: z.array(ScreenViewRuleSchema),
      confirm_settings: z.array(ScreenConfirmSettingSchema),
    }),
  },
  rename_agent: {
    input: z.strictObject({ agent_id: AgentId, name: AgentNameInput }),
    output: EmptyData,
  },
  revoke_agent: {
    input: z.strictObject({ agent_id: AgentId }),
    output: EmptyData,
  },
  resume_agent: {
    input: z.strictObject({ agent_id: AgentId }),
    output: EmptyData,
  },
  change_agent_permission: {
    input: ChangeAgentPermissionInput,
    output: z.strictObject({ rule_id: ViewRuleId.optional() }).optional(),
  },
} as const;

export type ScreenOperationName = keyof typeof SCREEN_API;

/** Wire JSON input sent to POST /api/ops/{Name}. */
export type ScreenInput<Name extends ScreenOperationName> = z.input<
  (typeof SCREEN_API)[Name]["input"]
>;

/** Parsed input received inside the operation after Zod validation. */
export type ParsedScreenInput<Name extends ScreenOperationName> = z.output<
  (typeof SCREEN_API)[Name]["input"]
>;

/** Output data field inside OpResult<Data> for operation {Name}. */
export type ScreenOutput<Name extends ScreenOperationName> = z.output<
  (typeof SCREEN_API)[Name]["output"]
>;

/**
 * Build the schema that validates a full OpResult<Data> JSON response from
 * POST /api/ops/{operation} at the screen boundary.
 */
export function screenResultSchema<Name extends ScreenOperationName>(
  name: Name,
) {
  return z.strictObject({
    status: z.enum([...RESULT_STATUSES, ...ERROR_STATUSES]),
    data: SCREEN_API[name].output.optional(),
    request_id: WaitId.optional(),
    retry_after: z.number().int().positive().optional(),
    message_id: MessageIdSchema,
    message_params: z
      .record(z.string(), z.union([z.string(), z.number()]))
      .optional(),
  });
}
