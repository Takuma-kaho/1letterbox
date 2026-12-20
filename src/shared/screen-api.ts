// Input and output shapes for the stage 5 screen API (/api/ops/{operation}):
// home, approvals, agents, addresses, and mail/quarantine.
// Stage 6 (sending), stage 7 (personal mail), and stage 8 (notifications,
// global logs, data export/wipe) operations are intentionally excluded here.
// Keeping these in shared lets both web/ (which may only import shared) and
// src/ops/ validate against one single source of truth. Operations where the
// screen needs an explicit agent_id (change_agent_permission,
// unshare_agent_address) use a separate user-only name so MCP tool schemas
// stay clean for agents.
// See docs/04_design/02_internal/04_screen_detail.md「2-3. 人間だけの操作の名前」 and
// 「3. 画面ごと」
import { z } from "zod";
import {
  ACTOR_TYPES,
  AUDIT_ACTIONS,
  ADDRESS_KINDS,
  ADDRESS_STATUSES,
  AGENT_STATUSES,
  APPROVAL_KINDS,
  AUTH_MAIL_MODES,
  AVATAR_COLORS,
  AVATAR_IMAGE_MIMES,
  AVATAR_PROVIDERS,
  CONFIRM_MODES,
  CREDENTIAL_METHODS,
  ERROR_STATUSES,
  LEDGER_SOURCES,
  MAIL_CONNECTION_STATUSES,
  MAIL_SERVICES,
  LINK_MODES,
  MAIL_KINDS,
  MAIL_STATUSES,
  NOTIFICATION_TARGET_KINDS,
  OUTGOING_STATUSES,
  PAUSED_BY,
  RESULT_STATUSES,
  RISK_REASONS,
  SEND_ATTACHMENT_MODES,
  ATTACHMENT_MODES,
  UPDATE_STEPS,
  SEND_STATUSES,
  SEND_RULE_SCOPES,
  SUSPENDED_REASONS,
  TOOL_NAMES,
  VIEW_RULE_ORIGINS,
} from "./codes";
import {
  DAILY_SEND_LIMIT_MAX,
  DAILY_SEND_LIMIT_MIN,
  EXPORT_PASSWORD_MAX_LENGTH,
  EXPORT_PASSWORD_MIN_LENGTH,
  RETENTION_DAY_CHOICES,
} from "./config";
import { LOCALES } from "./i18n";
import { REPO_PATTERN } from "./inputs";
import {
  AddressId,
  AgentId,
  ApprovalId,
  AttachmentId,
  AuditLogId,
  LedgerEntryId,
  SessionId,
  MailConnectionId,
  MailId,
  NotificationTargetId,
  OutgoingAttachmentId,
  OutgoingMailId,
  SendRuleId,
  ServiceId,
  ViewRuleId,
  WaitId,
} from "./ids";
import {
  DiscordWebhookUrl,
  PushSubscription,
  RequestKey,
  TelegramBotToken,
  TelegramChatId,
} from "./inputs";
import {
  isAgentMessageId,
  SCREEN_MESSAGE_IDS,
  type AgentMessageId,
} from "./messages";

/** Agent display name (1 to 50 characters after trimming). */
export const AgentNameInput = z.string().trim().min(1).max(50);

/** Service name for an address entry (1 to 100 characters after trimming). */
export const ServiceNameInput = z.string().trim().min(1).max(100);

/** Lowercase domain name such as `mail.instagram.com`. */
export const ServiceDomainInput = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
  );

/** Custom avatar rendered by the screen (provider icon, emoji + palette token, or same-origin image URL). */
export const ScreenAgentAvatarSchema = z.discriminatedUnion("kind", [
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
    url: z.string().min(1).max(512),
  }),
]);
export type ScreenAgentAvatar = z.infer<typeof ScreenAgentAvatarSchema>;

/** Input to set_agent_avatar: null resets to default, provider picks a built-in brand icon, emoji picks glyph + color, image uploads bytes. */
export const AgentAvatarInputSchema = z.union([
  z.null(),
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
    /** Base64-encoded PNG/JPEG/WebP bytes (<= 150 KiB decoded). */
    data_base64: z.string().min(1).max(210_000),
  }),
]);
export type AgentAvatarInput = z.infer<typeof AgentAvatarInputSchema>;

/** Input to set_profile_avatar: the same as an agent's, without brand icons (a person has none). */
export const ProfileAvatarInputSchema = z.union([
  z.null(),
  z.strictObject({
    kind: z.literal("emoji"),
    emoji: z.string().trim().min(1).max(16),
    color: z.enum(AVATAR_COLORS),
  }),
  z.strictObject({
    kind: z.literal("image"),
    mime: z.enum(AVATAR_IMAGE_MIMES),
    /** Base64-encoded PNG/JPEG/WebP bytes (<= 150 KiB decoded). */
    data_base64: z.string().min(1).max(210_000),
  }),
]);

/** The user as the screen shows them: in the top bar and in settings. */
export const ScreenProfileSchema = z.strictObject({
  /** The name to show: the one the user set, or the GitHub login. */
  name: z.string(),
  /** The GitHub login the user signs in with. */
  github_login: z.string(),
  avatar: ScreenAgentAvatarSchema.nullable(),
});
export type ScreenProfile = z.infer<typeof ScreenProfileSchema>;

/** Normalised email address or sender string. */
export const NormalisedSender = z
  .string()
  .trim()
  .min(1)
  .max(320)
  .transform((text) => text.toLowerCase());

const SEND_RULE_EMAIL_RE =
  /^[^\s@<>(),;:\\"[\]]+@[^\s@<>(),;:\\"[\]]+\.[^\s@<>(),;:\\"[\]]+$/;
const SEND_RULE_DOMAIN_RE =
  /^@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/** Exact email address or @domain rule for send_rules. */
export const SendRuleRecipient = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .transform((text) => text.toLowerCase())
  .refine(
    (v) =>
      !v.includes("\r") &&
      !v.includes("\n") &&
      (SEND_RULE_DOMAIN_RE.test(v) || SEND_RULE_EMAIL_RE.test(v)),
    { message: "Must be an email address or @domain." },
  );

/** A sender of received files: an email address or @domain, in lower case. */
export const AttachmentSender = SendRuleRecipient;

/** The rules for received files from one sender. */
export const ScreenAttachmentRuleSchema = z.strictObject({
  sender: z.string(),
  mode: z.enum(ATTACHMENT_MODES),
});

/** One email address, in lower case. */
export const EmailAddressInput = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .transform((text) => text.toLowerCase())
  .refine((v) => SEND_RULE_EMAIL_RE.test(v), {
    message: "Must be an email address.",
  });

/** Either a received mail ID (m_) or an outgoing mail ID (out_). */
export const AnyMailId = z.union([MailId, OutgoingMailId]);
export type AnyMailId = z.infer<typeof AnyMailId>;

/** Either a received attachment ID (a_) or an outgoing attachment ID (oa_). */
export const AnyAttachmentId = z.union([AttachmentId, OutgoingAttachmentId]);
export type AnyAttachmentId = z.infer<typeof AnyAttachmentId>;

/** ISO 8601 UTC timestamp string returned in operation outputs. */
export const IsoDateTime = z.iso.datetime();

const MessageIdSchema = z.union([
  z.enum(SCREEN_MESSAGE_IDS),
  z.custom<AgentMessageId>(
    (value) => typeof value === "string" && isAgentMessageId(value),
  ),
]);

const EmptyData = z.undefined();

/** One row of the history (S09). No mail content or codes. */
export const ScreenLogItemSchema = z.strictObject({
  log_id: AuditLogId,
  at: IsoDateTime,
  actor: z.enum(ACTOR_TYPES),
  agent_id: AgentId.nullable(),
  agent_name: z.string().nullable(),
  action: z.enum(AUDIT_ACTIONS),
  operation: z.enum(TOOL_NAMES).nullable(),
  result: z.string(),
  target_id: z.string().nullable(),
});
export type ScreenLogItem = z.infer<typeof ScreenLogItemSchema>;

// ---------------------------------------------------------------------------
// Shared output items (home, approvals, agent detail)
// ---------------------------------------------------------------------------

/** An agent the user may choose while approving a transfer or a share. */
const ApprovalAgentChoiceSchema = z.strictObject({
  agent_id: AgentId,
  name: z.string(),
  avatar: ScreenAgentAvatarSchema.nullable(),
  /** Paused agents can still be chosen; the screen says they are paused. */
  suspended: z.boolean(),
  /** The agent whose name the requesting agent gave. */
  suggested: z.boolean(),
});

/** One waiting approval request shown on Home or in the Approval popup (S04). */
export const ApprovalItemSchema = z.strictObject({
  approval_id: ApprovalId,
  agent_name: z.string(),
  agent_avatar: ScreenAgentAvatarSchema.nullable().optional(),
  kind: z.enum(APPROVAL_KINDS),
  /** The service, or the sender's domain when the service is not known. */
  service: z.string().nullable(),
  address: z.string().nullable(),
  /** For a code: whether its sender was verified. */
  sender_verified: z.boolean().nullable(),
  /** For a send: it goes out from a personal address, in the user's name (W09). */
  from_personal: z.boolean().optional(),
  send_usage: z.object({ used: z.number(), limit: z.number() }).optional(),
  send_blocked: z.enum(["E10", "E13"]).optional(),
  /** For a dedicated-address send: recipients not yet in send_rules that approval can add. */
  allowable_recipients: z.array(z.string()).optional(),
  /**
   * For received files from a verified sender: the sender approve's
   * allow_sender would give files from without asking.
   */
  allowable_sender: z.string().optional(),
  operation: z.enum(TOOL_NAMES).nullable(),
  /** What the operation would do: its input, without request_key. */
  details: z.array(z.strictObject({ name: z.string(), value: z.string() })),
  /**
   * transfer_address and share_address: the agents the user chooses from,
   * passed back as approve's to_agent_id.
   */
  agent_choices: z.array(ApprovalAgentChoiceSchema).optional(),
  created_at: IsoDateTime,
  expires_at: IsoDateTime,
});
export type ApprovalItem = z.infer<typeof ApprovalItemSchema>;

/**
 * Warnings decided each time the summary is read. W02: forwarded mail has not
 * arrived for a while. W05: a suspended agent exists. W08: a personal address
 * can no longer send.
 */
export const HomeWarningSchema = z.discriminatedUnion("id", [
  /** No notification target: approval requests would go unseen. */
  z.strictObject({ id: z.literal("W01") }),
  z.strictObject({
    id: z.literal("W02"),
    address_id: AddressId,
    address: z.string(),
    mail_service: z.enum(MAIL_SERVICES),
  }),
  z.strictObject({
    id: z.literal("W05"),
    agent_id: AgentId,
    agent_name: z.string(),
  }),
  z.strictObject({
    id: z.literal("W08"),
    address_id: AddressId,
    address: z.string(),
  }),
  /** Received mails that could not be processed lately. Their raw mail is kept. */
  z.strictObject({ id: z.literal("W10"), count: z.number().int().positive() }),
  /** The key for one-click updates stops working within 30 days. */
  z.strictObject({ id: z.literal("W11"), days: z.number().int().min(0) }),
]);
export type HomeWarning = z.infer<typeof HomeWarningSchema>;

/** The name shown for a notification target, such as "Chrome · Mac". */
const NotificationLabel = z.string().trim().min(1).max(60);

/** One notification target on the notifications tab (S08). Never its secret. */
export const ScreenNotificationTargetSchema = z.strictObject({
  target_id: NotificationTargetId,
  kind: z.enum(NOTIFICATION_TARGET_KINDS),
  label: z.string(),
  created_at: IsoDateTime,
});
export type ScreenNotificationTarget = z.infer<
  typeof ScreenNotificationTargetSchema
>;

/** Latest agent-initiated action shown on a Home card (no mail content or codes). */
export const AgentActivitySchema = z.strictObject({
  operation: z.enum(TOOL_NAMES).nullable(),
  result: z.string(),
  at: IsoDateTime,
});
export type AgentActivity = z.infer<typeof AgentActivitySchema>;

/** One agent card on the Home screen (S10). */
export const AgentSummarySchema = z.strictObject({
  agent_id: AgentId,
  name: z.string(),
  avatar: ScreenAgentAvatarSchema.nullable(),
  status: z.enum(AGENT_STATUSES),
  suspended_reason: z.enum(SUSPENDED_REASONS).nullable(),
  plan_hold: z.enum(["free", "paid"]).optional(),
  credential_method: z.enum(CREDENTIAL_METHODS),
  address_count: z.number().int().nonnegative(),
  addresses: z.array(z.string()),
  pending_approval_count: z.number().int().nonnegative(),
  last_used_at: IsoDateTime.nullable(),
  last_activity: AgentActivitySchema.nullable(),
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

/** One send rule row shown in the Agent Detail popup Sending tab (S03). */
export const ScreenSendRuleSchema = z.strictObject({
  rule_id: SendRuleId,
  scope: z.enum(SEND_RULE_SCOPES),
  address_id: AddressId.nullable(),
  recipient: z.string(),
});
export type ScreenSendRule = z.infer<typeof ScreenSendRuleSchema>;

const AgentRefSchema = z.strictObject({
  agent_id: AgentId,
  name: z.string(),
  avatar: ScreenAgentAvatarSchema.nullable().optional(),
});

/** One service linked to an address in the Addresses tab / search popup (S02). */
export const ScreenAddressServiceSchema = z.strictObject({
  entry_id: LedgerEntryId,
  service_id: ServiceId.nullable(),
  name: z.string().nullable(),
  source: z.enum(LEDGER_SOURCES),
  domains: z.array(z.string()),
});
export type ScreenAddressService = z.infer<typeof ScreenAddressServiceSchema>;

/** One non-deleted address row for S03 Addresses tab and cross-agent search (S02). */
export const ScreenAddressSchema = z.strictObject({
  address_id: AddressId,
  address: z.string(),
  kind: z.enum(ADDRESS_KINDS),
  status: z.enum(ADDRESS_STATUSES).exclude(["deleted"]),
  paused_by: z.enum(PAUSED_BY).nullable(),
  plan_hold: z.enum(["free", "paid"]).optional(),
  owner_agent_id: AgentId.nullable(),
  owner_agent_name: z.string().nullable(),
  services: z.array(ScreenAddressServiceSchema),
  shared_with: z.array(AgentRefSchema),
  created_at: IsoDateTime,
});
export type ScreenAddress = z.infer<typeof ScreenAddressSchema>;

/** A personal mailbox connection on the Mail connections tab (S06). */
export const ScreenMailConnectionSchema = z.strictObject({
  agent_names: z.array(z.string()).optional(),
  plan_hold: z.enum(["free", "paid"]).optional(),
  connection_id: MailConnectionId,
  address_id: AddressId,
  address: z.string(),
  mail_service: z.enum(MAIL_SERVICES),
  forward_address: z.string(),
  status: z.enum(MAIL_CONNECTION_STATUSES),
  /** The mail service's confirmation code, only while waiting for it (I11). */
  confirm_code: z.string().nullable(),
  /** Gmail's link that confirms the forwarding, only while waiting for it (I15). */
  confirm_link: z.string().nullable(),
  last_received_at: IsoDateTime.nullable(),
  send_status: z.enum(SEND_STATUSES),
  send_account: z.string().nullable(),
  created_at: IsoDateTime,
});
export type ScreenMailConnection = z.infer<typeof ScreenMailConnectionSchema>;

/** The result of connect_mail and regenerate_forward_address (I10). */
const ForwardAddressOutput = z.strictObject({
  connection_id: MailConnectionId,
  address_id: AddressId,
  forward_address: z.string(),
  status: z.enum(MAIL_CONNECTION_STATUSES),
});

/** Summary row in the Mail screen list pane (S11 / S05). */
export const ScreenMailItemSchema = z.strictObject({
  mail_id: AnyMailId,
  direction: z.enum(["received", "sent"]),
  address_id: AddressId,
  to: z.string(),
  cc: z.array(z.string()),
  from: z.string(),
  subject: z.string(),
  received_at: IsoDateTime,
  delete_at: IsoDateTime.nullable(),
  kind: z.enum(MAIL_KINDS),
  status: z.enum(MAIL_STATUSES),
  outgoing_status: z.enum(OUTGOING_STATUSES).nullable(),
  sender_agent: AgentRefSchema.nullable(),
  sender_verified: z.boolean(),
  risk: z.array(z.enum(RISK_REASONS)),
  has_attachments: z.boolean(),
  readable_agents: z.array(AgentRefSchema),
  is_read: z.boolean().optional(),
  hidden_from_agents: z.boolean().optional(),
  has_pending_approval: z.boolean().optional(),
});
export type ScreenMailItem = z.infer<typeof ScreenMailItemSchema>;

/** Attachment metadata shown when reading a mail on the screen (S11). */
export const ScreenAttachmentSchema = z.strictObject({
  attachment_id: AnyAttachmentId,
  name: z.string(),
  type: z.string(),
  size: z.number().int().nonnegative(),
  download_path: z.string(),
});
export type ScreenAttachment = z.infer<typeof ScreenAttachmentSchema>;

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
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("send_rule"),
    action: z.literal("add"),
    value: z.strictObject({
      scope: z.literal("dedicated"),
      recipient: SendRuleRecipient,
    }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("send_rule"),
    action: z.literal("remove"),
    value: z.strictObject({ rule_id: SendRuleId }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("personal_sender"),
    action: z.literal("remove"),
    value: z.strictObject({ address_id: AddressId }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("personal_access"),
    action: z.literal("remove"),
    value: z.strictObject({ address_id: AddressId }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("daily_send_limit"),
    action: z.literal("set"),
    value: z.strictObject({
      limit: z
        .number()
        .int()
        .min(DAILY_SEND_LIMIT_MIN)
        .max(DAILY_SEND_LIMIT_MAX),
    }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("send_attachment"),
    action: z.literal("set"),
    value: z.strictObject({ mode: z.enum(SEND_ATTACHMENT_MODES) }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("attachment"),
    action: z.literal("set"),
    value: z.strictObject({
      sender: AttachmentSender,
      mode: z.enum(ATTACHMENT_MODES),
    }),
  }),
  z.strictObject({
    agent_id: AgentId,
    item: z.literal("attachment"),
    action: z.literal("remove"),
    value: z.strictObject({ sender: AttachmentSender }),
  }),
]);

// ---------------------------------------------------------------------------
// Screen operation contracts (stages 5-6)
// ---------------------------------------------------------------------------

/** Mail screen tabs available from stage 6 onward. */
export const MAIL_SCREEN_TABS = [
  "inbox",
  "sent",
  "action",
  "all",
  "quarantine",
  "trash",
] as const;
export type MailScreenTab = (typeof MAIL_SCREEN_TABS)[number];

const ApprovalDecisionInput = z.strictObject({ approval_id: ApprovalId });
const ApproveInput = z.strictObject({
  approval_id: ApprovalId,
  /** Dedicated-address send only: add unmatched recipients to send_rules. */
  allow_recipients: z.boolean().optional(),
  /** transfer_address and share_address: the agent the user chose. */
  to_agent_id: AgentId.optional(),
  /** Received files: give files from this sender without asking from now on. */
  allow_sender: z.boolean().optional(),
});
const AddressWriteInput = z.strictObject({
  address_id: AddressId,
  request_key: RequestKey,
});
const MailIdInput = z.strictObject({ mail_id: MailId });

export const SCREEN_API = {
  // One-click updates of a self-hosted copy (v2)
  get_update_status: {
    input: z.strictObject({}),
    output: z.strictObject({
      current_version: z.string(),
      /** A newer release, when there is one. */
      latest: z
        .strictObject({ version: z.string(), release_url: z.string() })
        .nullable(),
      /**
       * The GitHub key for updates, never its value. legacy_sync: the copy
       * still has the sync workflow of copies made before v2, which takes
       * upstream in without checking a signature and which the key could
       * start, so the user is asked to delete it.
       */
      key: z
        .strictObject({
          repo: z.string(),
          expires_at: IsoDateTime.nullable(),
          legacy_sync: z.boolean(),
        })
        .nullable(),
      /** The update last started, and how far it got. */
      run: z
        .strictObject({
          target_version: z.string(),
          state: z.enum(["running", "failed", "done"]),
          step: z.enum(UPDATE_STEPS),
        })
        .nullable(),
    }),
  },
  set_update_key: {
    input: z.strictObject({
      repo: z.string().trim().regex(REPO_PATTERN),
      token: z.string().trim().min(20).max(400),
    }),
    output: EmptyData,
  },
  remove_update_key: { input: z.strictObject({}), output: EmptyData },
  start_update: { input: z.strictObject({}), output: EmptyData },

  // Home & approvals
  get_home_summary: {
    input: z.strictObject({ include_setup: z.boolean().optional() }),
    output: z.strictObject({
      pending_approval_count: z.number().int().nonnegative(),
      quarantined_count: z.number().int().nonnegative(),
      warnings: z.array(HomeWarningSchema),
      approvals: z.array(ApprovalItemSchema),
      agents: z.array(AgentSummarySchema),
      /** The user's settings the whole screen uses. */
      locale: z.enum(LOCALES),
      /** Days mail is kept. Null keeps it forever. */
      retention_days: z.number().int().positive().nullable(),
      profile: ScreenProfileSchema,
      setup: z
        .strictObject({
          accountCreatedAt: z.number().int(),
          firstAgent: z.boolean(),
          plan: z.enum(["free", "paid"]).optional(),
        })
        .optional(),
      /** Installed app version (e.g. "1.0.0"). */
      app_version: z.string().optional(),
      /** Present when the daily release check found a newer stable version (I07). */
      update_available: z
        .strictObject({
          latest_version: z.string(),
          release_url: z.string(),
        })
        .nullable()
        .optional(),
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
    input: ApproveInput,
    output: EmptyData,
  },
  reject: {
    input: ApprovalDecisionInput,
    output: EmptyData,
  },

  /** The user's own name. Empty goes back to the GitHub login. */
  rename_profile: {
    input: z.strictObject({ name: z.string().trim().max(50) }),
    output: EmptyData,
  },
  set_profile_avatar: {
    input: z.strictObject({ avatar: ProfileAvatarInputSchema }),
    output: z.strictObject({ avatar: ScreenAgentAvatarSchema.nullable() }),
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
      avatar: ScreenAgentAvatarSchema.nullable(),
      status: z.enum(AGENT_STATUSES),
      suspended_reason: z.enum(SUSPENDED_REASONS).nullable(),
      plan_hold: z.enum(["free", "paid"]).optional(),
      credential_method: z.enum(CREDENTIAL_METHODS),
      /** The app name its login connection gave, or null for a key agent. */
      app_name: z.string().nullable(),
      last_used_at: IsoDateTime.nullable(),
      created_at: IsoDateTime,
      auth_mails: z.enum(AUTH_MAIL_MODES),
      links: z.enum(LINK_MODES),
      view_rules: z.array(ScreenViewRuleSchema),
      confirm_settings: z.array(ScreenConfirmSettingSchema),
      send_rules: z.array(ScreenSendRuleSchema),
      /** The personal addresses this agent may send from. */
      personal_senders: z.array(
        z.strictObject({ address_id: AddressId, address: z.string() }),
      ),
      daily_send_limit: z.number().int(),
      send_attachment: z.enum(SEND_ATTACHMENT_MODES),
      /** How received files are given, per sender. Others are asked for. */
      attachment_rules: z.array(ScreenAttachmentRuleSchema),
    }),
  },
  rename_agent: {
    input: z.strictObject({ agent_id: AgentId, name: AgentNameInput }),
    output: EmptyData,
  },
  set_agent_avatar: {
    input: z.strictObject({
      agent_id: AgentId,
      avatar: AgentAvatarInputSchema,
    }),
    output: z.strictObject({
      avatar: ScreenAgentAvatarSchema.nullable(),
    }),
  },
  revoke_agent: {
    input: z.strictObject({ agent_id: AgentId }),
    output: EmptyData,
  },
  resume_agent: {
    input: z.strictObject({ agent_id: AgentId }),
    output: EmptyData,
  },
  /** Take a revoked agent off the home list. Undone with unhide_agent. */
  hide_agent: {
    input: z.strictObject({ agent_id: AgentId }),
    output: EmptyData,
  },
  unhide_agent: {
    input: z.strictObject({ agent_id: AgentId }),
    output: EmptyData,
  },
  /** The user stops an agent for a while. Undone with resume_agent. */
  pause_agent: {
    input: z.strictObject({ agent_id: AgentId }),
    output: EmptyData,
  },
  change_agent_permission: {
    input: ChangeAgentPermissionInput,
    output: z
      .strictObject({
        rule_id: z.union([ViewRuleId, SendRuleId]).optional(),
      })
      .optional(),
  },

  // Addresses & cross-agent search (S02 in S03 / search popup)
  list_addresses: {
    input: z.strictObject({
      agent_id: AgentId.optional(),
      include_personal: z.boolean().optional(),
    }),
    output: z.strictObject({ addresses: z.array(ScreenAddressSchema) }),
  },
  create_agent_address: {
    input: z.strictObject({
      agent_id: AgentId,
      service: ServiceNameInput.optional(),
    }),
    output: z.strictObject({ address_id: AddressId, address: z.string() }),
  },
  add_address_service: {
    input: z.strictObject({
      agent_id: AgentId,
      address_id: AddressId,
      name: ServiceNameInput,
      domains: z
        .array(ServiceDomainInput)
        .max(10)
        .default([])
        .transform((domains) => [...new Set(domains)]),
    }),
    output: z.strictObject({
      entry_id: LedgerEntryId,
      service_id: ServiceId,
    }),
  },
  update_address_service: {
    input: z.strictObject({
      entry_id: LedgerEntryId,
      name: ServiceNameInput,
      domains: z
        .array(ServiceDomainInput)
        .max(10)
        .default([])
        .transform((domains) => [...new Set(domains)]),
    }),
    output: z.strictObject({
      entry_id: LedgerEntryId,
      service_id: ServiceId,
    }),
  },
  remove_address_service: {
    input: z.strictObject({
      entry_id: LedgerEntryId,
    }),
    output: EmptyData,
  },
  pause_address: {
    input: AddressWriteInput,
    output: EmptyData,
  },
  resume_address: {
    input: AddressWriteInput,
    output: EmptyData,
  },
  delete_address: {
    input: AddressWriteInput,
    output: EmptyData,
  },
  transfer_agent_address: {
    input: z.strictObject({ address_id: AddressId, to_agent_id: AgentId }),
    output: EmptyData,
  },
  share_agent_address: {
    input: z.strictObject({ address_id: AddressId, to_agent_id: AgentId }),
    output: EmptyData,
  },
  unshare_agent_address: {
    input: z.strictObject({
      address_id: AddressId,
      agent_id: AgentId.optional(),
    }),
    output: EmptyData,
  },
  unregister_service: {
    input: z.strictObject({
      entry_id: LedgerEntryId,
      request_key: RequestKey,
    }),
    output: EmptyData,
  },
  set_sender_kind: {
    input: z.strictObject({
      sender: NormalisedSender,
      kind: z.enum(MAIL_KINDS).nullable(),
      request_key: RequestKey,
    }),
    output: EmptyData,
  },

  // Mail & quarantine (stage 5: received and quarantined mail only)
  list_all_mails: {
    input: z.strictObject({
      tab: z.enum(MAIL_SCREEN_TABS).optional(),
      agent_id: AgentId.optional(),
      address_id: AddressId.optional(),
      kind: z.enum(MAIL_KINDS).optional(),
      query: z.string().trim().max(200).optional(),
      limit: z.number().int().min(1).max(100).default(20),
      cursor: z.string().min(1).optional(),
    }),
    output: z.strictObject({
      mails: z.array(ScreenMailItemSchema),
      next_cursor: z.string().nullable(),
    }),
  },
  read_any_mail: {
    input: z.strictObject({
      mail_id: AnyMailId,
      allow_external_images: z.boolean().optional(),
    }),
    output: z.strictObject({
      mail_id: AnyMailId,
      direction: z.enum(["received", "sent"]),
      address_id: AddressId,
      to: z.string(),
      cc: z.array(z.string()),
      from: z.string(),
      sender_domain: z.string(),
      subject: z.string(),
      received_at: IsoDateTime,
      delete_at: IsoDateTime.nullable(),
      kind: z.enum(MAIL_KINDS),
      status: z.enum(MAIL_STATUSES),
      outgoing_status: z.enum(OUTGOING_STATUSES).nullable(),
      sender_agent: AgentRefSchema.nullable(),
      sender_verified: z.boolean(),
      risk: z.array(z.enum(RISK_REASONS)),
      readable_agents: z.array(AgentRefSchema),
      text: z.string().nullable(),
      sanitized_html: z.string().nullable(),
      html_frame_path: z.string().nullable().optional(),
      has_blocked_images: z.boolean(),
      attachments: z.array(ScreenAttachmentSchema),
      candidate_services: z.array(
        z.strictObject({ service_id: ServiceId, name: z.string() }),
      ),
      is_read: z.boolean().optional(),
      hidden_from_agents: z.boolean().optional(),
      pending_approval: ApprovalItemSchema.nullable().optional(),
    }),
  },
  delete_mail: {
    input: z.strictObject({ mail_id: AnyMailId }),
    output: EmptyData,
  },
  restore_mail: {
    input: z.strictObject({ mail_id: AnyMailId }),
    output: EmptyData,
  },
  set_mail_hidden: {
    input: z.strictObject({ mail_id: MailId, hidden: z.boolean() }),
    output: EmptyData,
  },
  add_service_domain: {
    input: z.strictObject({ mail_id: MailId, service_id: ServiceId }),
    output: EmptyData,
  },
  release_quarantined: {
    input: MailIdInput,
    output: EmptyData,
  },
  discard_quarantined: {
    input: MailIdInput,
    output: EmptyData,
  },
  restore_quarantined: {
    input: MailIdInput,
    output: EmptyData,
  },

  // Personal mail connections (S06 in S07)
  list_mail_connections: {
    input: z.strictObject({}),
    output: z.strictObject({
      connections: z.array(ScreenMailConnectionSchema),
      limit: z.number().int().nonnegative().nullable().optional(),
    }),
  },
  connect_mail: {
    input: z.strictObject({
      address: EmailAddressInput,
      mail_service: z.enum(MAIL_SERVICES).default("gmail"),
    }),
    output: ForwardAddressOutput,
  },
  regenerate_forward_address: {
    input: z.strictObject({ address_id: AddressId }),
    output: ForwardAddressOutput,
  },
  disconnect_mail: {
    input: AddressWriteInput,
    output: EmptyData,
  },
  disconnect_sending: {
    input: z.strictObject({ address_id: AddressId }),
    output: EmptyData,
  },
  allow_personal_sender: {
    input: z.strictObject({ agent_id: AgentId, address_id: AddressId }),
    output: EmptyData,
  },
  add_personal_send_rule: {
    input: z.strictObject({
      agent_id: AgentId,
      address_id: AddressId,
      recipient: SendRuleRecipient,
    }),
    output: z.strictObject({ rule_id: SendRuleId }),
  },

  // Settings: general
  change_locale: {
    input: z.strictObject({ locale: z.enum(LOCALES) }),
    output: EmptyData,
  },
  change_retention: {
    input: z.strictObject({
      days: z.union([z.literal(RETENTION_DAY_CHOICES), z.literal("forever")]),
      request_key: RequestKey,
    }),
    output: EmptyData,
  },
  list_sessions: {
    input: z.strictObject({}),
    output: z.strictObject({
      sessions: z.array(
        z.strictObject({
          session_id: SessionId,
          device_name: z.string(),
          last_used_at: IsoDateTime,
          /** The login this screen is using. */
          current: z.boolean(),
        }),
      ),
    }),
  },
  revoke_session: {
    input: z.strictObject({ session_id: SessionId }),
    output: EmptyData,
  },

  // Settings: notifications (S08)
  list_notification_targets: {
    input: z.strictObject({}),
    output: z.strictObject({
      targets: z.array(ScreenNotificationTargetSchema),
      /** The app's public key for browser notices, or null when it has none. */
      web_push_key: z.string().nullable(),
    }),
  },
  add_notification_target: {
    input: z.discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("web_push"),
        label: NotificationLabel,
        subscription: PushSubscription,
      }),
      z.strictObject({
        kind: z.literal("discord"),
        label: NotificationLabel,
        webhook_url: DiscordWebhookUrl,
      }),
      z.strictObject({
        kind: z.literal("telegram"),
        label: NotificationLabel,
        bot_token: TelegramBotToken,
        chat_id: TelegramChatId,
      }),
    ]),
    output: z.strictObject({ target_id: NotificationTargetId }),
  },
  remove_notification_target: {
    input: z.strictObject({ target_id: NotificationTargetId }),
    output: EmptyData,
  },
  /** Sends one test notice. send_failed when the target did not take it. */
  test_notification: {
    input: z.strictObject({ target_id: NotificationTargetId }),
    output: EmptyData,
  },

  // Settings: data management
  /**
   * On success the answer is the export file itself (FL2), not JSON. A
   * failed call answers with JSON as other operations do.
   */
  export_data: {
    input: z.strictObject({
      password: z
        .string()
        .min(EXPORT_PASSWORD_MIN_LENGTH)
        .max(EXPORT_PASSWORD_MAX_LENGTH),
    }),
    output: EmptyData,
  },
  /** Self-hosted only. Every row and every file is deleted. */
  delete_all_data: {
    input: z.strictObject({}),
    output: EmptyData,
  },

  // Settings: history (S09)
  list_logs: {
    input: z.strictObject({
      agent_id: AgentId.optional(),
      action: z.enum(AUDIT_ACTIONS).optional(),
      /** From this time (inclusive). */
      since: IsoDateTime.optional(),
      /** Up to this time (exclusive). */
      until: IsoDateTime.optional(),
      limit: z.number().int().min(1).max(100).default(50),
      cursor: z.string().min(1).optional(),
    }),
    output: z.strictObject({
      logs: z.array(ScreenLogItemSchema),
      next_cursor: z.string().nullable(),
    }),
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
