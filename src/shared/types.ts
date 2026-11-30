// Main types passed between modules.
// See docs/04_design/02_internal/01_data_structure.md「5. プログラムの中の主な型」
import type { OpStatus } from "./codes";
import type { AgentId, CredentialId, SessionId, WaitId } from "./ids";
import type { AgentMessageId } from "./messages";

/** Who called an operation. */
export type Actor =
  | { type: "agent"; agent_id: AgentId; credential_id: CredentialId }
  | { type: "user"; session_id: SessionId }
  | { type: "system" };

/** The result of an operation. Expected errors are results too, not exceptions. */
export type OpResult<T> = {
  status: OpStatus;
  data?: T;
  /** Set while waiting. */
  request_id?: WaitId;
  /** Seconds until the agent should call again. */
  retry_after?: number;
  /** The text for the screen, or the next_step text for agents. */
  message_id: AgentMessageId;
  /** Values for the braces in the message, as {field} in A08. */
  message_params?: Record<string, string | number>;
};
