// Main types passed between modules.
// See docs/04_design/02_internal/01_data_structure.md「5. プログラムの中の主な型」
import type { OpStatus } from "./codes";
import type {
  AddressId,
  AgentId,
  CredentialId,
  SessionId,
  WaitId,
} from "./ids";
import type { MessageId } from "./messages";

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
  message_id: MessageId;
  /** Values for the braces in the message, as {field} in A08. */
  message_params?: Record<string, string | number>;
  /**
   * A received file given to an agent (get_attachment), with its content or
   * a short-lived link. Never kept with the result.
   */
  file?: GivenFile;
};

/** A file in a tool result: inline content, or a link to download it from. */
export type GivenFile =
  | { name: string; type: string; content_base64: string }
  | { name: string; type: string; path: string; expires_at: number };

/**
 * What a waiting call listens for: a code arriving at an address, or a
 * change to its own wait (an approval decided).
 */
export type WakeKey = `address:${AddressId}` | `wait:${WaitId}`;

/**
 * Waiting calls, held in the memory of the data store.
 * See docs/04_design/02_internal/00_internal_design.md「3-3. 外に見せる関数」
 */
export type Waiter = {
  /**
   * Wait until one of the keys is woken, or until ms pass. Resolves true when
   * woken. The keys are listened to from the moment this is called, before
   * it returns, so a wake right after a transaction is never missed.
   */
  waitFor(keys: readonly WakeKey[], ms: number): Promise<boolean>;
  /** Wake every call waiting for the key. */
  wake(key: WakeKey): void;
};
