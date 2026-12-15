// The only way to write logs. The fields are fixed by type: IDs, states,
// counts, and result values. There is no field for free text, so bodies,
// subjects, codes, links, and secrets cannot be passed by mistake.
// See docs/05_development/01_coding_rules.md「6. ログ」
import type {
  ArcFailure,
  MailStage,
  NotificationTargetKind,
  OpStatus,
  OperationName,
} from "./codes";
import type { AgentId, CredentialId } from "./ids";

export type LogEvent =
  | "hosted_throttled"
  | "hosted_dispatch"
  | "operation_finished"
  | "operation_failed"
  | "login_failed"
  | "consent_failed"
  | "client_lookup_failed"
  | "mail_rejected"
  | "mail_stage_failed"
  | "mail_failure_unrecorded"
  | "mail_job_invalid"
  | "email_send_failed"
  | "gmail_send_failed"
  | "arc_failed"
  | "scheduled_failed"
  | "update_check_failed"
  | "export_failed"
  | "retention_cleanup_failed"
  | "notice_failed";

/** Error names that may be logged. Anything else is logged as "other". */
export type ErrorName =
  "Error" | "TypeError" | "RangeError" | "SyntaxError" | "other";

export type LogFields = {
  agent_id?: AgentId;
  credential_id?: CredentialId;
  operation?: OperationName;
  stage?: MailStage;
  status?: OpStatus;
  count?: number;
  elapsed_ms?: number;
  error_name?: ErrorName;
  /** The HTTP status an outside service answered with. */
  http_status?: number;
  /** Which ARC check a forwarded mail failed. */
  arc_failure?: ArcFailure;
  /** Which ARC set (instance) failed. */
  instance?: number;
  /** Which kind of notification target a notice failed on. */
  target_kind?: NotificationTargetKind;
};

/** The kind of an error, without its message or stack, which may hold mail content or secrets. */
export function errorNameOf(error: unknown): ErrorName {
  if (error instanceof TypeError) return "TypeError";
  if (error instanceof RangeError) return "RangeError";
  if (error instanceof SyntaxError) return "SyntaxError";
  if (error instanceof Error) return "Error";
  return "other";
}

export function logEvent(event: LogEvent, fields: LogFields = {}): void {
  // eslint-disable-next-line no-console -- This module is the one place that writes logs.
  console.log(JSON.stringify({ event, ...fields }));
}
