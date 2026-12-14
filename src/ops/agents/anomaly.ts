// Finding an agent that behaves unusually, and stopping it.
// See docs/04_design/02_internal/03_processing_logic.md「10. おかしな動きの検知」 and
// docs/04_design/01_external/07_security.md「6-2. 監視（侵入検知システムの代わり）」
import {
  ANOMALY_CODE_CALLS,
  ANOMALY_OUT_OF_RANGE_SENDS,
  ANOMALY_REJECTIONS,
} from "../../shared/config";
import { AuditLogId, newId, type AgentId } from "../../shared/ids";
import { suspendAgent } from "../../store/agents";
import { countRejectedApprovalsSince } from "../../store/approval-requests";
import { insertAuditLog } from "../../store/audit-logs";
import type { Db } from "../../store/db";
import { listDedicatedOutgoingRecipientsSince } from "../../store/outgoing-mails";
import { countRequestKeysSince } from "../../store/request-keys";
import { allRecipientsAllowed, listSendRules } from "../../store/send-rules";
import {
  cancelAgentRequests,
  type ExpiryContext,
} from "../approvals/approvals";

/**
 * Whether an agent went over any limit, counting what it did up to `now`:
 * new get_code calls (a call again with request_id or the same request_key
 * is not new), mails from dedicated addresses to recipients outside its
 * range, and requests the user rejected.
 * Mails from a personal address are not counted: each one needs approval
 * anyway, so an agent replying for the user would be stopped for using the
 * product as meant.
 */
export function isOverLimits(db: Db, agentId: AgentId, now: number): boolean {
  const codeCalls = countRequestKeysSince(
    db,
    agentId,
    "get_code",
    now - ANOMALY_CODE_CALLS.window_ms,
  );
  if (codeCalls > ANOMALY_CODE_CALLS.count) return true;
  const rejections = countRejectedApprovalsSince(
    db,
    agentId,
    now - ANOMALY_REJECTIONS.window_ms,
  );
  if (rejections > ANOMALY_REJECTIONS.count) return true;
  // The range as it is now: recipients the user has since allowed no longer count.
  const rules = listSendRules(db, agentId, "dedicated");
  const outOfRange = listDedicatedOutgoingRecipientsSince(
    db,
    agentId,
    now - ANOMALY_OUT_OF_RANGE_SENDS.window_ms,
  ).filter((recipients) => !allRecipientsAllowed(recipients, rules)).length;
  return outOfRange > ANOMALY_OUT_OF_RANGE_SENDS.count;
}

/**
 * Stop the agent (reason: unusual behaviour), cancel what it is waiting for
 * the user on, and record it. Runs inside the transaction.
 */
export function suspendForAnomaly(ctx: ExpiryContext, agentId: AgentId): void {
  // Only an active agent gets this far, so it always changes.
  suspendAgent(ctx.db, agentId, "anomaly");
  cancelAgentRequests(ctx, agentId);
  insertAuditLog(ctx.db, {
    id: newId(AuditLogId),
    at: ctx.now,
    actor: "system",
    agent_id: agentId,
    action: "agent_suspended",
    operation: null,
    result: "anomaly",
    target_id: agentId,
  });
  ctx.notify({ kind: "agent_suspended", agent_id: agentId, reason: "anomaly" });
}
