// Code definitions: the fixed values for states and kinds. Only the values used
// in this version are listed. Each list is kept as a const array, so the same
// values build both the TypeScript type and the input checks.
// See docs/04_design/01_external/02_code_definition.md

// 3. Addresses and the ledger
export const ADDRESS_KINDS = ["dedicated", "personal"] as const;
export type AddressKind = (typeof ADDRESS_KINDS)[number];
export const ADDRESS_STATUSES = ["active", "paused", "deleted"] as const;
export type AddressStatus = (typeof ADDRESS_STATUSES)[number];
export const PAUSED_BY = ["agent", "user"] as const;
export type PausedBy = (typeof PAUSED_BY)[number];
export const LEDGER_SOURCES = ["issued", "reported"] as const;
export type LedgerSource = (typeof LEDGER_SOURCES)[number];
export const MAIL_CONNECTION_STATUSES = [
  "waiting_confirm",
  "connected",
  "disconnected",
] as const;
export type MailConnectionStatus = (typeof MAIL_CONNECTION_STATUSES)[number];
export const MAIL_SERVICES = ["gmail"] as const;
export type MailServiceName = (typeof MAIL_SERVICES)[number];
export const SEND_METHODS = ["gmail_api"] as const;
export type SendMethod = (typeof SEND_METHODS)[number];
export const SEND_STATUSES = ["not_connected", "connected", "expired"] as const;
export type SendStatus = (typeof SEND_STATUSES)[number];

// 4. Agents and permissions
export const AGENT_STATUSES = ["active", "suspended", "revoked"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];
export const SUSPENDED_REASONS = [
  "anomaly",
  "inactive",
  "self",
  "user",
] as const;
export type SuspendedReason = (typeof SUSPENDED_REASONS)[number];
export const CREDENTIAL_METHODS = ["oauth", "key"] as const;
export type CredentialMethod = (typeof CREDENTIAL_METHODS)[number];
export const CONFIRM_MODES = ["none", "always"] as const;
export type ConfirmMode = (typeof CONFIRM_MODES)[number];
export const LINK_MODES = ["verified_only", "all"] as const;
export type LinkMode = (typeof LINK_MODES)[number];
export const AUTH_MAIL_MODES = ["hidden", "shown"] as const;
export type AuthMailMode = (typeof AUTH_MAIL_MODES)[number];
export const SEND_ATTACHMENT_MODES = ["always", "within_range"] as const;
/** How received attachments from a sender are given (attachment_rules). */
export const ATTACHMENT_MODES = ["withhold", "ask", "provide"] as const;
export type AttachmentMode = (typeof ATTACHMENT_MODES)[number];
/** What read_mail says about each received attachment. */
export const ATTACHMENT_STATUSES = [
  "provided",
  "withheld",
  "needs_approval",
] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];
/** Why a received file is never given, whatever the rule. */
export const ATTACHMENT_BLOCKS = ["executable", "mismatch"] as const;
export type AttachmentBlock = (typeof ATTACHMENT_BLOCKS)[number];
export type SendAttachmentMode = (typeof SEND_ATTACHMENT_MODES)[number];
export const SEND_RULE_SCOPES = ["dedicated", "personal"] as const;
export type SendRuleScope = (typeof SEND_RULE_SCOPES)[number];
export const AVATAR_COLORS = [
  "zinc",
  "cream",
  "yellow",
  "peach",
  "coral",
  "pink",
  "lavender",
  "violet",
  "sky",
  "ice",
  "mint",
  "green",
  "lime",
  "silver",
  "slate",
  "steel",
  "charcoal",
  "obsidian",
] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];
export const AVATAR_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;
export type AvatarImageMime = (typeof AVATAR_IMAGE_MIMES)[number];
export const AVATAR_PROVIDERS = [
  "claude",
  "claudecode",
  "openai",
  "gemini",
  "antigravity",
  "cursor",
  "grok",
  "grokbot",
  "muse",
  "hermes",
  "windsurf",
  "copilot",
  "deepseek",
  "perplexity",
  "mistral",
  "cline",
  "roocode",
  "manus",
  "openclaw",
  "devin",
  "kiro",
  "qwen",
  "ollama",
] as const;
export type AvatarProvider = (typeof AVATAR_PROVIDERS)[number];

// 5. Mail
export const MAIL_KINDS = [
  "auth",
  "notice",
  "promo",
  "personal",
  "other",
] as const;
export type MailKind = (typeof MAIL_KINDS)[number];
export const MAIL_STATUSES = ["normal", "quarantined", "discarded"] as const;
export type MailStatus = (typeof MAIL_STATUSES)[number];
export const QUARANTINE_REASONS = ["paused_address"] as const;
export type QuarantineReason = (typeof QUARANTINE_REASONS)[number];
/** Why a mail got a risk label. Labeled mail is not hidden. */
export const RISK_REASONS = [
  "injection_phrase",
  "service_impersonation",
  "misleading_link",
] as const;
export type RiskReason = (typeof RISK_REASONS)[number];
export const CODE_KINDS = ["code", "link"] as const;
export type CodeKind = (typeof CODE_KINDS)[number];
export const CODE_STATUSES = ["pending", "expired"] as const;
export type CodeStatus = (typeof CODE_STATUSES)[number];

// 6. Approvals and sending
export const APPROVAL_KINDS = [
  "code",
  "send",
  "operation",
  "attachment",
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "cancelled",
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const OUTGOING_STATUSES = [
  "unknown",
  "waiting",
  "sent",
  "rejected",
  "expired",
  "failed",
  "cancelled",
] as const;
export type OutgoingStatus = (typeof OUTGOING_STATUSES)[number];

// 7. Tool results and errors
export const RESULT_STATUSES = [
  "ok",
  "waiting_arrival",
  "waiting_approval",
  "ambiguous",
  "not_arrived",
  "rejected",
  "expired",
  "send_failed",
  "send_disconnected",
] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];
export const ERROR_STATUSES = [
  "not_found",
  "invalid_input",
  "suspended",
  "rate_limited",
  "file_too_large",
  "file_not_allowed",
  "address_limit",
  "not_available",
] as const;
export type ErrorStatus = (typeof ERROR_STATUSES)[number];
export type OpStatus = ResultStatus | ErrorStatus;

// One-click updates: the steps shown while an update runs.
export const UPDATE_STEPS = ["fetch", "verify", "deploy"] as const;
export type UpdateStep = (typeof UPDATE_STEPS)[number];

// 8. Notifications and the audit log
export const NOTIFICATION_KINDS = [
  "approval_request",
  "quarantine",
  "agent_suspended",
  "send_disconnected",
  "update_failed",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const NOTIFICATION_TARGET_KINDS = [
  "web_push",
  "discord",
  "telegram",
] as const;
export type NotificationTargetKind = (typeof NOTIFICATION_TARGET_KINDS)[number];
export const ACTOR_TYPES = ["agent", "user", "system"] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];
export const AUDIT_ACTIONS = [
  "tool_called",
  "approved",
  "rejected",
  "login_succeeded",
  "login_failed",
  "setting_changed",
  "agent_suspended",
  "mail_quarantined",
  "data_exported",
  "mail_failed",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

// 9. Values not shown on the screen
export const WAIT_STATUSES = [
  "waiting_arrival",
  "waiting_approval",
  "done",
  "not_arrived",
  "expired",
  "rejected",
  "cancelled",
] as const;
export type WaitStatus = (typeof WAIT_STATUSES)[number];
export const VIEW_RULE_ORIGINS = [
  "manual",
  "issued",
  "shared",
  "connected",
] as const;
export type ViewRuleOrigin = (typeof VIEW_RULE_ORIGINS)[number];

// The stages a received mail goes through, in order.
// See docs/04_design/02_internal/01_data_structure.md「5-3. Queuesに入れる形（`MailJob`）」
export const MAIL_STAGES = ["verify", "store", "notify"] as const;
export type MailStage = (typeof MAIL_STAGES)[number];

// The tools listed for agents in this version.
// See docs/04_design/02_internal/02_external_interface.md「3-3. 最初の版で出すツール」「3-5. 次の版で出すツール」
export const TOOL_NAMES = [
  "create_address",
  "register_service",
  "list_ledger",
  "unregister_service",
  "list_mails",
  "read_mail",
  "get_code",
  "get_attachment",
  "send_mail",
  "pause_address",
  "resume_address",
  "unshare_address",
  "get_my_permissions",
  "change_permission",
  "suspend_self",
  "list_my_logs",
  "list_my_waits",
  "delete_address",
  "transfer_address",
  "share_address",
  "set_sender_kind",
  "change_retention",
  "disconnect_mail",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

// Operations only a person can run, from the screen API. They are never listed
// as tools. Tools a person can also run from the screen (pause_address,
// delete_address, set_sender_kind, change_retention, disconnect_mail and
// others) share the tool's input shape and are listed in TOOL_NAMES only.
// Transferring and sharing take an agent chosen by the user, so the screen
// has its own names for them (transfer_agent_address, share_agent_address).
// See docs/04_design/01_external/10_operation_list.md「2. 操作の一覧」 and
// docs/04_design/02_internal/04_screen_detail.md「2-3. 人間だけの操作の名前」
export const USER_OPERATION_NAMES = [
  "approve",
  "reject",
  "list_approvals",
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
  "list_addresses",
  "create_agent_address",
  "add_address_service",
  "update_address_service",
  "remove_address_service",
  "transfer_agent_address",
  "share_agent_address",
  "unshare_agent_address",
  "list_all_mails",
  "read_any_mail",
  "delete_mail",
  "restore_mail",
  "set_mail_hidden",
  "add_service_domain",
  "release_quarantined",
  "discard_quarantined",
  "restore_quarantined",
  "list_mail_connections",
  "connect_mail",
  "regenerate_forward_address",
  "disconnect_sending",
  "allow_personal_sender",
  "add_personal_send_rule",
  "list_logs",
  "change_locale",
  "rename_profile",
  "set_profile_avatar",
  "list_sessions",
  "revoke_session",
  "export_data",
  "get_update_status",
  "set_update_key",
  "remove_update_key",
  "start_update",
  "delete_all_data",
  "list_notification_targets",
  "add_notification_target",
  "remove_notification_target",
  "test_notification",
] as const;
export type UserOperationName = (typeof USER_OPERATION_NAMES)[number];
export type OperationName = ToolName | UserOperationName;

export function isToolName(name: string): name is ToolName {
  return TOOL_NAMES.some((tool) => tool === name);
}

/** Why a forwarded mail's ARC chain did not pass, for the log. Only which check, never content. */
export const ARC_FAILURES = [
  "no_sets",
  "malformed",
  "too_long",
  "chain_failed",
  "signature_invalid",
  "signature_other_domain",
  "seal_invalid",
  "sealer_other_domain",
] as const;
export type ArcFailure = (typeof ARC_FAILURES)[number];
