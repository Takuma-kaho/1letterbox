// A notice to send to the user's notification targets, as operations ask for
// it. Only IDs and counts: the text is made when it is sent, in the user's
// language, and never holds a code, a body, or a subject.
// See docs/04_design/01_external/09_message_list.md「2. 通知（N）」
import type { SuspendedReason } from "./codes";
import type { AgentId, ApprovalId, NotificationTargetId } from "./ids";

export type Notice =
  /** N01, N03, N04 or N09, by the request's kind and where it sends from. */
  | { kind: "approval_request"; approval_id: ApprovalId }
  /** N06. */
  | { kind: "agent_suspended"; agent_id: AgentId; reason: SuspendedReason }
  /** N08: mail that came to addresses the agent paused, in the last hour. */
  | { kind: "quarantine"; agent_id: AgentId; count: number }
  /** N10. */
  | { kind: "send_disconnected" }
  /** N11: an update failed; the version that keeps running. */
  | { kind: "update_failed"; version: string };

/** Sends notices. Sending never throws: a target that fails is logged and skipped. */
export type Notifier = {
  send(notices: readonly Notice[]): Promise<void>;
  /** Send a test notice to one target. Whether it was taken. */
  test(targetId: NotificationTargetId): Promise<boolean>;
};
