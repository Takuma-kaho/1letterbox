// Waiting for the user's approval, on the agent's side: making the approval
// request and its wait for a tier 2 call, and reading where a wait stands.
// Expiry is decided by time when a request is read, so an expired request is
// never treated as pending, even before it is cleaned up.
// See docs/04_design/02_internal/03_processing_logic.md「8-1. 待つ（エージェントの側）」 and
// 「9. 期限の処理」
import { isToolName, type WaitStatus } from "../shared/codes";
import { OPERATION_APPROVAL_TTL_MS } from "../shared/config";
import {
  AgentId,
  ApprovalId,
  OutgoingMailId,
  WaitId,
  newId,
} from "../shared/ids";
import type { OpResult } from "../shared/types";
import {
  decideApproval,
  findApproval,
  insertApproval,
  listPendingApprovalsByAgent,
  type ApprovalRow,
} from "../store/approval-requests";
import {
  cancelWaitingOutgoingMailsByAgent,
  updateOutgoingMailStatus,
} from "../store/outgoing-mails";
import { endWait, insertWait, listWaitsByApproval } from "../store/waits";
import type { WaitRow } from "../store/waits";
import type { OperationContext, Step, Waiting } from "./operation";
import type { AnyOperation } from "./run-operation";
import { storedResultOf } from "./stored-result";

/** What ending a request needs: no caller, so the scheduled jobs can do it too. */
export type ExpiryContext = Pick<
  OperationContext,
  "db" | "now" | "wake" | "notify"
>;

/** What the agent gets when a wait ends this way. IDs and states only. */
export const ENDED_RESULTS = {
  rejected: { status: "rejected", message_id: "A04" },
  expired: { status: "expired", message_id: "A05" },
  // Checked again on approval and not run (processing logic 8-3).
  cancelled: { status: "not_found", message_id: "A07" },
} as const satisfies Record<string, OpResult<never>>;

/**
 * Ask the user to approve a tier 2 call: make the approval request and the
 * wait the agent calls again with. Runs inside the transaction.
 */
export function requestApproval(
  ctx: OperationContext,
  operation: AnyOperation,
  input: unknown,
): Waiting {
  if (ctx.actor.type !== "agent" || operation.prepare !== undefined)
    throw new Error("This call cannot be approved.");
  const tool = operation.name;
  if (!isToolName(tool)) throw new Error("Only tools can be approved.");
  const approvalId = newId(ApprovalId);
  const expiresAt = ctx.now + OPERATION_APPROVAL_TTL_MS;
  insertApproval(ctx.db, {
    id: approvalId,
    agent_id: ctx.actor.agent_id,
    kind: "operation",
    target_id: null,
    operation: tool,
    operation_input: input,
    status: "pending",
    created_at: ctx.now,
    expires_at: expiresAt,
    decided_at: null,
  });
  ctx.notify({ kind: "approval_request", approval_id: approvalId });
  const waitId = newId(WaitId);
  insertWait(ctx.db, {
    id: waitId,
    agent_id: ctx.actor.agent_id,
    tool,
    input,
    status: "waiting_approval",
    approval_id: approvalId,
    result: null,
    started_at: ctx.now,
    expires_at: expiresAt,
  });
  // TODO(#51): send the approval notice (N04).
  return waitingFor(waitId, expiresAt);
}

/**
 * Where a wait for an approval stands. Ended waits give their stored result;
 * a request past its limit ends as expired. Runs inside the transaction.
 */
export function resumeApprovalWait(
  ctx: OperationContext,
  wait: WaitRow,
): Step<unknown> {
  if (wait.status !== "waiting_approval" || wait.approval_id === null)
    return endedResult(wait);
  const approval = findApproval(ctx.db, wait.approval_id);
  if (approval === null) throw new Error("A wait has no approval request.");
  if (approval.status === "pending" && approval.expires_at <= ctx.now) {
    expireApproval(ctx, approval);
    return ENDED_RESULTS.expired;
  }
  return waitingFor(wait.id, approval.expires_at);
}

/** End a pending request past its limit, and every wait on it. */
export function expireApproval(
  ctx: ExpiryContext,
  approval: ApprovalRow,
): void {
  decideApproval(ctx.db, approval.id, "expired", ctx.now);
  if (approval.kind === "send") {
    const outgoingId = OutgoingMailId.safeParse(approval.target_id);
    if (outgoingId.success) {
      updateOutgoingMailStatus(ctx.db, outgoingId.data, "expired");
    }
  }
  endWaits(ctx, approval, "expired", ENDED_RESULTS.expired);
}

/**
 * Cancel everything an agent is waiting for the user on: its pending
 * requests, their waits, and its mails waiting to be sent. For an agent
 * that was revoked or suspended.
 */
export function cancelAgentRequests(
  ctx: ExpiryContext,
  agentId: AgentId,
): void {
  for (const approval of listPendingApprovalsByAgent(ctx.db, agentId)) {
    if (decideApproval(ctx.db, approval.id, "cancelled", ctx.now))
      endWaits(ctx, approval, "cancelled", ENDED_RESULTS.cancelled);
  }
  cancelWaitingOutgoingMailsByAgent(ctx.db, agentId);
}

/**
 * End every wait on a request with the same result, and wake the calls
 * waiting on them. The result must hold IDs and states only.
 */
export function endWaits(
  ctx: ExpiryContext,
  approval: ApprovalRow,
  status: Exclude<WaitStatus, "waiting_arrival" | "waiting_approval">,
  result: unknown,
): void {
  for (const wait of listWaitsByApproval(ctx.db, approval.id)) {
    if (endWait(ctx.db, wait.id, status, result)) ctx.wake(`wait:${wait.id}`);
  }
}

/** The result kept on a wait that has ended. */
function endedResult(wait: WaitRow): OpResult<unknown> {
  if (wait.result === null) throw new Error("An ended wait has no result.");
  return storedResultOf(wait.result);
}

function waitingFor(waitId: WaitId, until: number): Waiting {
  return {
    waiting: {
      wait_id: waitId,
      status: "waiting_approval",
      wake_on: [`wait:${waitId}`],
      until,
    },
  };
}
