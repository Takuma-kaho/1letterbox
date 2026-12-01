// The only way to write logs. The fields are fixed by type: IDs, states,
// counts, and result values. There is no field for free text, so bodies,
// subjects, codes, links, and secrets cannot be passed by mistake.
// See docs/05_development/01_coding_rules.md「6. ログ」
import type { MailStage, OpStatus, ToolName } from "./codes";
import type { AgentId, CredentialId } from "./ids";

export type LogEvent =
  | "operation_finished"
  | "operation_failed"
  | "login_failed"
  | "consent_failed"
  | "mail_rejected"
  | "mail_stage_failed"
  | "mail_job_invalid"
  | "mail_checked"
  | "model_failed";

/** Why the model gave no answer: no answer in time, the call threw, the answer had an unknown shape, or the flags could not be read. */
export type ModelFailure =
  "timeout" | "error" | "unexpected_answer" | "unreadable_answer";

/** Error names that may be logged. Anything else is logged as "other". */
export type ErrorName =
  "Error" | "TypeError" | "RangeError" | "SyntaxError" | "other";

export type LogFields = {
  agent_id?: AgentId;
  credential_id?: CredentialId;
  operation?: ToolName;
  stage?: MailStage;
  status?: OpStatus;
  count?: number;
  elapsed_ms?: number;
  error_name?: ErrorName;
  /** The result of the safety check. */
  injection?: boolean;
  phishing?: boolean;
  model_failure?: ModelFailure;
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
