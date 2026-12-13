// Settings values. Times are in milliseconds.
// See docs/04_design/02_internal/00_internal_design.md「9. 設定値の一覧（案）」
// Values marked as proposals there may change after testing.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Length of the random part of an ID. */
export const ID_RANDOM_LENGTH = 16;

/** How long one call waits before returning a waiting result. Muse cuts a call at 45 seconds. */
export const CALL_WAIT_MS = 38 * SECOND;
/**
 * Seconds until an agent should call again with request_id. The server
 * already waits up to CALL_WAIT_MS in each call, so the agent calls again
 * almost at once (proposal).
 */
export const RETRY_AFTER_SECONDS = 1;
/** How long a code waits for the agent after it arrives. */
export const CODE_TTL_MS = 5 * MINUTE;
/** How long get_code waits for a code to arrive, from its first call. */
export const CODE_WAIT_MS = 5 * MINUTE;
/** How far before its first call get_code looks for codes that already arrived. */
export const CODE_LOOKBACK_MS = 5 * MINUTE;
/** How long a code approval request stays open. */
export const CODE_APPROVAL_TTL_MS = 10 * MINUTE;
/** How long a tier 2 operation approval request stays open. */
export const OPERATION_APPROVAL_TTL_MS = HOUR;
/** How long an outgoing mail approval request stays open. */
export const SEND_APPROVAL_TTL_MS = 24 * HOUR;
/** A request for received files waits as long as a send: the user may be away. */
export const ATTACHMENT_APPROVAL_TTL_MS = 24 * HOUR;
/** Received files up to this size go in the tool result; larger ones as a link. */
export const ATTACHMENT_INLINE_MAX_BYTES = 10 * 1024 * 1024;
/** How long a link to a received file works. */
export const FILE_LINK_TTL_MS = 10 * MINUTE;
/** How long a code stays usable after it is approved. */
export const CODE_AFTER_APPROVAL_MS = 10 * MINUTE;
/** How long a screen login lasts after its last use. */
export const SESSION_TTL_MS = 30 * DAY;
/** How long an agent connection may go unused before it is suspended. */
export const AGENT_INACTIVE_MS = 90 * DAY;
/** How long the audit log is kept. */
export const AUDIT_LOG_RETENTION_MS = 90 * DAY;
/** How long a request_key result is kept. */
export const REQUEST_KEY_TTL_MS = 24 * HOUR;
/** How long a mail counts as a reply target after it is sent. */
export const REPLY_WINDOW_MS = 30 * DAY;
/** Default number of days to keep mail bodies. */
export const DEFAULT_RETENTION_DAYS = 90;
/** Keep periods the user can choose, in days. Keeping forever is the other choice. */
export const RETENTION_DAY_CHOICES = [1, 7, 30, 90, 365] as const;
/** Notification targets the user may have at once. */
export const MAX_NOTIFICATION_TARGETS = 10;
/** The shortest password for an export file. A stolen file can be tried offline. */
export const EXPORT_PASSWORD_MIN_LENGTH = 12;
/** The longest password for an export file. */
export const EXPORT_PASSWORD_MAX_LENGTH = 256;

/** Calls per agent connection per minute on MCP. */
export const MCP_CALLS_PER_MINUTE = 60;
/** Calls per screen login per minute on the screen API. */
export const API_CALLS_PER_MINUTE = 120;
/** Login attempts per minute. */
export const LOGIN_CALLS_PER_MINUTE = 10;

/** Length of the random local part of a dedicated address (before the @). */
export const ADDRESS_LOCAL_PART_LENGTH = 10;
/**
 * Length of the random local part of a forward address for personal mail.
 * Longer than a dedicated address, because anyone who knows it can send mail
 * that looks forwarded.
 */
export const FORWARD_ADDRESS_LOCAL_PART_LENGTH = 24;
/** No forwarded mail for this long on a connected personal mail counts as not arriving (W02). */
export const FORWARD_SILENT_MS = 7 * DAY;
/** Addresses one agent can have. */
export const ADDRESSES_PER_AGENT = 50;
/** Default number of recipients an agent can send to per day. */
export const DEFAULT_DAILY_SEND_LIMIT = 20;
/**
 * Default for files attached to sent mail: no approval for recipients the
 * agent may already send to. The user can switch it to "always".
 */
export const DEFAULT_SEND_ATTACHMENT = "within_range";
/** Range a user can choose for the daily send limit. */
export const DAILY_SEND_LIMIT_MIN = 1;
export const DAILY_SEND_LIMIT_MAX = 500;
/** Total size of attachments on one outgoing mail. */
export const OUTGOING_ATTACHMENTS_MAX_BYTES = 18 * 1024 * 1024;

/** Anomaly thresholds: count within a window. */
export const ANOMALY_CODE_CALLS = {
  count: 10,
  window_ms: 10 * MINUTE,
} as const;
export const ANOMALY_OUT_OF_RANGE_SENDS = {
  count: 5,
  window_ms: HOUR,
} as const;
export const ANOMALY_REJECTIONS = { count: 3, window_ms: HOUR } as const;

/** How long a DNS answer (a DKIM key) is remembered. */
export const DNS_CACHE_MS = HOUR;
/** How long a DNS lookup may take. */
export const DNS_TIMEOUT_MS = 5 * SECOND;
/** DKIM signatures checked per mail, so a mail with many cannot cost many lookups. */
export const DKIM_MAX_SIGNATURES = 5;
/** ARC sets checked per mail. A longer chain counts as not checked, so it cannot cost many lookups. */
export const ARC_MAX_SETS = 5;
/**
 * Domains whose ARC seal may sit on top of the mail service's: Cloudflare
 * Email Routing seals every mail once before handing it to the Worker.
 */
export const ARC_RECEIVER_SEALERS: readonly string[] = ["cloudflare-email.net"];

/** Retries for a stage of the mail pipeline. */
export const PIPELINE_RETRIES = 3;
/** A mail that could not be processed is warned about on Home for this long (W10). */
export const MAIL_FAILED_WARN_MS = 7 * DAY;
