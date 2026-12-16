import { atSendLimit } from "../../store/send-budget";
// approve and reject: the user decides an agent's approval request. Only a
// person can call them (tier 3); they are never listed as tools.
// Before running an approved operation, what the agent asked for is checked
// again, because things may have changed while it waited (8-3). If the check
// fails, nothing runs: the request and its waits are cancelled, and the agent
// gets not_found (send_disconnected when sending from a personal address was
// cut off). The approved operation runs in the agent's name; the log
// keeps that the user approved it.
// See docs/04_design/02_internal/03_processing_logic.md「8-2. 決める（人間の側）」 and
// 「8-3. 承認したときに、もう一度確かめること」
import { CODE_AFTER_APPROVAL_MS } from "../../shared/config";
import {
  AuditLogId,
  CodeId,
  MailId,
  OutgoingMailId,
  SendRuleId,
  newId,
} from "../../shared/ids";
import type { ScreenMessageId } from "../../shared/messages";
import { SCREEN_API, type ParsedScreenInput } from "../../shared/screen-api";
import type { OpResult } from "../../shared/types";
import { findAgent } from "../../store/agents";
import { decideApproval, findApproval } from "../../store/approval-requests";
import type { ApprovalRow } from "../../store/approval-requests";
import { upsertAttachmentRule } from "../../store/attachment-rules";
import { insertAuditLog } from "../../store/audit-logs";
import {
  deleteCodesOfMail,
  findCode,
  findGivableCode,
  setCodeExpiry,
} from "../../store/codes";
import {
  findOutgoingMail,
  markOutgoingMailSent,
  updateOutgoingMailStatus,
} from "../../store/outgoing-mails";
import {
  insertSendRule,
  listSendRules,
  unmatchedRecipients,
} from "../../store/send-rules";
import { findVisibleMail } from "../../store/mails";
import { listWaitsByApproval } from "../../store/waits";
import { ENDED_RESULTS, endWaits, expireApproval } from "./approvals";
import { canStillGetCode } from "../mails/get-code";
import {
  isWaiting,
  type AfterCommitEnv,
  type ApproverChoice,
  type OperationContext,
  type OperationDefinition,
  type StoredResult,
} from "../core/operation";
import type { AnyOperation } from "../core/run-operation";
import {
  deliverOutgoingMail,
  isSendingCut,
  sendableAddress,
} from "../send/send-mail";

type ApproveInput = ParsedScreenInput<"approve">;
type RejectInput = ParsedScreenInput<"reject">;

const SEND_DISCONNECTED = {
  status: "send_disconnected",
  message_id: "A19",
} as const satisfies OpResult<never>;

type ApproveCarrier = {
  send?: {
    approval: ApprovalRow;
    outgoing_id: OutgoingMailId;
    from_address: string;
  };
  prepared?: unknown;
  /** The approved operation's afterCommit, with its result and prepared value. */
  operationAfterCommit?: (env: AfterCommitEnv) => Promise<unknown>;
};

/** Finds an operation by name, to run an approved one. */
export type OperationLookup = (name: string) => AnyOperation | undefined;

/** approve and reject. approve runs operations found through the lookup. */
export function decisionOperations(lookup: OperationLookup): AnyOperation[] {
  return [approveOperation(lookup), rejectOperation];
}

function approveOperation(
  lookup: OperationLookup,
): OperationDefinition<ApproveInput, never, ApproveCarrier> {
  return {
    name: "approve",
    actors: ["user"],
    input: SCREEN_API.approve.input,
    // A person's call; request_key is only for agents.
    writes: true,
    tier: () => 3,
    inScope: (ctx, input) => findApproval(ctx.db, input.approval_id) !== null,
    async prepare(config, rawInput, db) {
      if (db === undefined) return {};
      const parsed = SCREEN_API.approve.input.safeParse(rawInput);
      if (!parsed.success) return {};
      const approval = findApproval(db, parsed.data.approval_id);
      await db.mail?.prepareAttachmentChoice(
        approval,
        parsed.data.allow_sender,
      );
      if (
        approval === null ||
        approval.status !== "pending" ||
        approval.kind !== "operation" ||
        approval.operation === null
      ) {
        return {};
      }
      const operation = lookup(approval.operation);
      if (operation?.prepare === undefined) return {};
      return {
        prepared: await operation.prepare(config, approval.operation_input, db),
      };
    },
    run(ctx, input, carrier) {
      const approval = pendingApproval(ctx, input);
      if (!("id" in approval)) return approval;
      switch (approval.kind) {
        case "operation":
          return runApprovedOperation(ctx, approval, lookup, carrier, {
            ...(input.to_agent_id === undefined
              ? {}
              : { to_agent_id: input.to_agent_id }),
          });
        case "code":
          return approveCode(ctx, approval);
        case "send":
          return approveSend(
            ctx,
            approval,
            carrier,
            input.allow_recipients === true,
          );
        case "attachment":
          return approveAttachment(ctx, approval, input.allow_sender === true);
      }
    },
    async afterCommit(env, step, carrier) {
      if (carrier.operationAfterCommit !== undefined) {
        await carrier.operationAfterCommit(env);
        return step;
      }
      if (carrier.send === undefined) return step;
      const { approval, outgoing_id, from_address } = carrier.send;
      const outcome = await deliverOutgoingMail(env, outgoing_id);
      return env.commit((ctx): OpResult<never> => {
        if (outcome.kind === "sent") {
          markOutgoingMailSent(
            ctx.db,
            outgoing_id,
            outcome.message_id,
            ctx.now,
          );
          endWaits(ctx, approval, "done", {
            status: "ok",
            data: { outgoing_id },
            message_id: "A30",
          });
          logDecision(ctx, approval, "approved", "ok");
          return { status: "ok", message_id: "I16" };
        }
        if (outcome.kind === "unknown") {
          updateOutgoingMailStatus(ctx.db, outgoing_id, "unknown");
          endWaits(ctx, approval, "done", {
            status: "send_failed",
            message_id: "A35",
          });
          logDecision(ctx, approval, "approved", "send_failed");
          return { status: "send_failed", message_id: "E11" };
        }
        updateOutgoingMailStatus(ctx.db, outgoing_id, "failed");
        if (outcome.kind === "limited") {
          endWaits(ctx, approval, "done", {
            status: "rate_limited",
            message_id: "A34",
          });
          logDecision(ctx, approval, "approved", "rate_limited");
          return { status: "rate_limited", message_id: "E10" };
        }
        if (outcome.kind === "disconnected") {
          endWaits(ctx, approval, "done", SEND_DISCONNECTED);
          logDecision(ctx, approval, "approved", "send_disconnected");
          return {
            status: "send_disconnected",
            message_id: "W08",
            message_params: { address: from_address },
          };
        }
        endWaits(ctx, approval, "done", {
          status: "send_failed",
          message_id: "A15",
        });
        logDecision(ctx, approval, "approved", "send_failed");
        return { status: "send_failed", message_id: "E06" };
      });
    },
    storedResult: (result) => result,
  };
}

const rejectOperation: OperationDefinition<RejectInput, never> = {
  name: "reject",
  actors: ["user"],
  input: SCREEN_API.reject.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) => findApproval(ctx.db, input.approval_id) !== null,
  run(ctx, input) {
    const approval = pendingApproval(ctx, input);
    if (!("id" in approval)) return approval;
    decideApproval(ctx.db, approval.id, "rejected", ctx.now);
    endWaits(ctx, approval, "rejected", ENDED_RESULTS.rejected);
    // A rejected code is never given to anyone, and neither is anything
    // else taken from its mail (a login link next to it).
    const codeId = CodeId.safeParse(approval.target_id);
    const code =
      approval.kind === "code" && codeId.success
        ? findCode(ctx.db, codeId.data)
        : null;
    if (code !== null) deleteCodesOfMail(ctx.db, code.mail_id);
    if (approval.kind === "send") {
      const outgoingId = OutgoingMailId.safeParse(approval.target_id);
      if (outgoingId.success) {
        updateOutgoingMailStatus(ctx.db, outgoingId.data, "rejected");
      }
    }
    logDecision(ctx, approval, "rejected", "rejected");
    return decided("rejected");
  },
  storedResult: (result) => result,
};

/**
 * The request if it is still pending and in time. Otherwise what the screen
 * shows: a request decided before (a double press) is left as it is, and one
 * past its limit ends as expired.
 */
function pendingApproval(
  ctx: OperationContext,
  input: Pick<ApproveInput, "approval_id">,
): ApprovalRow | OpResult<never> {
  const approval = findApproval(ctx.db, input.approval_id);
  if (approval === null) throw new Error("The approval is not in scope.");
  if (approval.status !== "pending") return decided(approval.status);
  if (approval.expires_at <= ctx.now) {
    expireApproval(ctx, approval);
    return decided("expired");
  }
  return approval;
}

/**
 * Check the request again, then run the operation in the agent's name.
 * The result goes to the waits, and the waiting calls are woken.
 */
function runApprovedOperation(
  ctx: OperationContext,
  approval: ApprovalRow,
  lookup: OperationLookup,
  carrier: ApproveCarrier,
  choice: ApproverChoice,
): OpResult<never> {
  const operation =
    approval.operation === null ? undefined : lookup(approval.operation);
  if (operation === undefined || !operation.writes)
    throw new Error("The approved operation cannot be run.");
  // The stored input is the output of the first parse. Parsing it again
  // must give the same value, so a tier 2 operation's input schema may only
  // normalize (trim, lower case, remove repeats), never change the type of a
  // field. A schema that does would fail here, before anything runs.
  const parsed = operation.input.parse(approval.operation_input);
  // What the user must choose is checked first, so a missing or wrong choice
  // leaves the request pending for the user to choose again.
  const input =
    operation.withApproverChoice === undefined
      ? parsed
      : operation.withApproverChoice(ctx.db, parsed, choice);
  if (input === null) {
    return {
      status: "invalid_input",
      message_id: "A08",
      message_params: { field: "to_agent_id" },
    };
  }
  const agentCtx: OperationContext = {
    ...ctx,
    actor: { type: "agent", agent_id: approval.agent_id, credential_id: null },
  };
  if (findAgent(ctx.db, approval.agent_id)?.status !== "active")
    return cancel(ctx, approval, "I13");
  if (!operation.inScope(agentCtx, input)) return cancel(ctx, approval, "I14");

  // Mark this request approved before running, so operations that cancel other
  // pending approvals on the same address (delete_address, transfer_address)
  // never cancel the request being approved right now.
  decideApproval(ctx.db, approval.id, "approved", ctx.now);
  const result = operation.run(agentCtx, input, carrier.prepared);
  if (isWaiting(result)) throw new Error("An approved operation waited.");
  if (operation.afterCommit !== undefined) {
    const afterCommit = operation.afterCommit.bind(operation);
    const prepared = carrier.prepared;
    carrier.operationAfterCommit = (env) => afterCommit(env, result, prepared);
  }
  endWaits(
    ctx,
    approval,
    "done",
    approvedResult(operation.storedResult(result)),
  );
  logDecision(ctx, approval, "approved", result.status);
  return decided("approved");
}

/**
 * An ok result of an approved call says that the user approved it (A30), to
 * the agent. Operations the screen can call too end with a screen message
 * (I05), which must never reach an agent.
 */
function approvedResult(result: StoredResult): StoredResult {
  return result.status === "ok" ? { ...result, message_id: "A30" } : result;
}

/**
 * Approve a code: check it again (8-3), then keep it 10 minutes from now and
 * wake the waiting calls, which give it. The code itself is not touched here.
 */
function approveCode(
  ctx: OperationContext,
  approval: ApprovalRow,
): OpResult<never> {
  if (findAgent(ctx.db, approval.agent_id)?.status !== "active")
    return cancel(ctx, approval, "I13");
  const codeId = CodeId.safeParse(approval.target_id);
  const code = codeId.success ? findGivableCode(ctx.db, codeId.data) : null;
  if (
    code === null ||
    code.expires_at <= ctx.now ||
    !canStillGetCode(ctx.db, approval.agent_id, code)
  )
    return cancel(ctx, approval, "I14");
  decideApproval(ctx.db, approval.id, "approved", ctx.now);
  // Never shorter than now: another request for the same code (a shared
  // address) may keep it longer.
  setCodeExpiry(
    ctx.db,
    code.id,
    Math.max(code.expires_at, ctx.now + CODE_AFTER_APPROVAL_MS),
  );
  for (const wait of listWaitsByApproval(ctx.db, approval.id))
    ctx.wake(`wait:${wait.id}`);
  logDecision(ctx, approval, "approved", "ok");
  return decided("approved");
}

/**
 * Approve an outgoing mail: re-check agent and sender address (8-3), mark the
 * approval decided atomically to prevent double-sends (SEC11), and schedule
 * delivery in afterCommit before waking waiting calls.
 */
function approveSend(
  ctx: OperationContext,
  approval: ApprovalRow,
  carrier: ApproveCarrier,
  allowRecipients: boolean,
): OpResult<never> {
  if (findAgent(ctx.db, approval.agent_id)?.status !== "active")
    return cancel(ctx, approval, "I13");
  const outgoingId = OutgoingMailId.safeParse(approval.target_id);
  const outgoing = outgoingId.success
    ? findOutgoingMail(ctx.db, outgoingId.data)
    : null;
  const sender =
    outgoing === null || outgoing.status !== "waiting"
      ? null
      : sendableAddress(ctx.db, approval.agent_id, outgoing.from_address_id);
  if (outgoing === null || sender === null) {
    return cancel(ctx, approval, "I14");
  }
  if (ctx.sendingPaused) return { status: "not_available", message_id: "E13" };
  if (sender.kind === "dedicated" && atSendLimit(ctx))
    return { status: "rate_limited", message_id: "E10" };
  if (isSendingCut(ctx.db, outgoing.from_address_id))
    return cancel(ctx, approval, "I14", SEND_DISCONNECTED);
  decideApproval(ctx.db, approval.id, "approved", ctx.now);
  // T18: never widen personal send rules from the approval popup.
  if (allowRecipients && sender.kind === "dedicated") {
    const toAdd = unmatchedRecipients(
      [...outgoing.to, ...outgoing.cc],
      listSendRules(ctx.db, approval.agent_id, "dedicated"),
    );
    for (const recipient of toAdd) {
      insertSendRule(ctx.db, {
        id: newId(SendRuleId),
        agent_id: approval.agent_id,
        scope: "dedicated",
        address_id: null,
        recipient,
        created_at: ctx.now,
      });
      insertAuditLog(ctx.db, {
        id: newId(AuditLogId),
        at: ctx.now,
        actor: "user",
        agent_id: approval.agent_id,
        action: "setting_changed",
        operation: null,
        result: "send_rule_added",
        target_id: approval.agent_id,
      });
    }
  }
  carrier.send = {
    approval,
    outgoing_id: outgoing.id,
    from_address: sender.address,
  };
  return decided("approved");
}

/**
 * Approve the files of a received mail: check again that the agent may still
 * read the mail (8-3), then wake the waiting calls, which give the files.
 * With allow_sender, files from the same sender are given from now on
 * without asking, when the sender was verified (a sender that was not
 * could be anyone).
 */
function approveAttachment(
  ctx: OperationContext,
  approval: ApprovalRow,
  allowSender: boolean,
): OpResult<never> {
  if (findAgent(ctx.db, approval.agent_id)?.status !== "active")
    return cancel(ctx, approval, "I13");
  const mailId = MailId.safeParse(approval.target_id);
  const mail = mailId.success
    ? findVisibleMail(ctx.db, approval.agent_id, mailId.data)
    : null;
  if (mail === null) return cancel(ctx, approval, "I14");
  decideApproval(ctx.db, approval.id, "approved", ctx.now);
  if (allowSender && mail.sender_verified && mail.from_address !== "") {
    upsertAttachmentRule(
      ctx.db,
      {
        agent_id: approval.agent_id,
        sender: mail.from_address.toLowerCase(),
        mode: "provide",
      },
      ctx.now,
    );
  }
  for (const wait of listWaitsByApproval(ctx.db, approval.id))
    ctx.wake(`wait:${wait.id}`);
  logDecision(ctx, approval, "approved", "ok");
  return decided("approved");
}

/** Do not run: cancel the request and its waits, and say why on the screen. */
function cancel(
  ctx: OperationContext,
  approval: ApprovalRow,
  why: Extract<ScreenMessageId, "I13" | "I14">,
  forAgent: OpResult<never> = ENDED_RESULTS.cancelled,
): OpResult<never> {
  decideApproval(ctx.db, approval.id, "cancelled", ctx.now);
  if (approval.kind === "send") {
    const outgoingId = OutgoingMailId.safeParse(approval.target_id);
    if (outgoingId.success) {
      updateOutgoingMailStatus(ctx.db, outgoingId.data, "cancelled");
    }
  }
  endWaits(ctx, approval, "cancelled", forAgent);
  logDecision(ctx, approval, "approved", "cancelled");
  return { status: "not_found", message_id: why };
}

/** What the screen shows for a request in a decided state. */
function decided(
  status: Exclude<ApprovalRow["status"], "pending">,
): OpResult<never> {
  switch (status) {
    case "approved":
      return { status: "ok", message_id: "I02" };
    case "rejected":
      return { status: "rejected", message_id: "I03" };
    case "expired":
      return { status: "expired", message_id: "I04" };
    case "cancelled":
      return { status: "not_found", message_id: "I14" };
  }
}

/** Record who decided: the user, about this agent's request. */
function logDecision(
  ctx: OperationContext,
  approval: ApprovalRow,
  action: "approved" | "rejected",
  result: string,
): void {
  insertAuditLog(ctx.db, {
    id: newId(AuditLogId),
    at: ctx.now,
    actor: "user",
    agent_id: approval.agent_id,
    action,
    operation: approval.operation,
    result,
    target_id: approval.id,
  });
}
