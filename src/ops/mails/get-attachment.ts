// get_attachment: give an agent a file attached to a mail it may read.
// Whether it is given, asked for, or withheld is decided by attachmentAccess.
// When the user must approve, one request covers every file of the mail, and
// the call waits for it like get_code does.
//
// The content is read after the transaction, for the caller alone (finish).
// Results kept in request_keys and waits hold the file's ID, name, type, and
// size only, never its content or where it is kept.
// See docs/04_design/02_internal/03_processing_logic.md「6-4. 受け取った添付ファイルを渡す（`get_attachment`）」 and
// docs/04_design/01_external/06_data_exchange.md「3-10. 受け取った添付ファイルの受け渡し」
import { z } from "zod";
import {
  ATTACHMENT_APPROVAL_TTL_MS,
  ATTACHMENT_INLINE_MAX_BYTES,
  FILE_LINK_TTL_MS,
} from "../../shared/config";
import { systemClock } from "../../shared/clock";
import { makeFileLinkPath } from "../../shared/file-link";
import {
  ApprovalId,
  AttachmentId,
  WaitId,
  newId,
  type AgentId,
} from "../../shared/ids";
import type { OpResult } from "../../shared/types";
import {
  findApproval,
  findAttachmentApproval,
  insertApproval,
} from "../../store/approval-requests";
import type { Db } from "../../store/db";
import { blockOf, SNIFF_BYTES } from "../../shared/file-safety";
import { getFile, getFileHead } from "../../store/files";
import {
  findAttachment,
  findVisibleMail,
  markAttachmentChecked,
  type AttachmentRow,
  type MailRow,
} from "../../store/mails";
import { endWait, findWait, insertWait, type WaitRow } from "../../store/waits";
import { ENDED_RESULTS, expireApproval } from "../approvals/approvals";
import { attachmentAccess } from "./attachment-access";
import { RequestKey } from "../core/inputs";
import type {
  OperationContext,
  OperationDefinition,
  Step,
  Waiting,
} from "../core/operation";
import { storedResultOf } from "../core/stored-result";

const Input = z.strictObject({
  attachment_id: AttachmentId,
  request_key: RequestKey,
});
type Input = z.infer<typeof Input>;

type Output = {
  attachment_id: AttachmentId;
  name: string;
  type: string;
  size: number;
};

/**
 * Where the file of the call is kept, read before the transaction. For a
 * file kept before v2 that was not checked yet, its first bytes too.
 */
type Prepared =
  | (Pick<AttachmentRow, "id" | "name" | "type" | "size" | "content_key"> & {
      head: Uint8Array | null;
    })
  | null;

/** The file and its mail, when the agent may read the mail. */
function fileOf(
  db: Db,
  agentId: AgentId,
  attachmentId: AttachmentId,
): { file: AttachmentRow; mail: MailRow } | null {
  const file = findAttachment(db, attachmentId);
  if (file === null) return null;
  const mail = findVisibleMail(db, agentId, file.mail_id);
  return mail === null ? null : { file, mail };
}

export const getAttachment: OperationDefinition<Input, Output, Prepared> = {
  name: "get_attachment",
  actors: ["agent"],
  recall: true,
  input: Input,
  writes: true,
  tier: () => 1,
  // A file of mail out of reach looks as if it does not exist.
  inScope: (ctx, input) =>
    ctx.actor.type === "agent" &&
    fileOf(ctx.db, ctx.actor.agent_id, input.attachment_id) !== null,
  // The file is found by its ID, or through the wait of a call again with
  // request_id. Nothing here says whether the agent may have it: run and
  // resume decide that, and finish only gives the file of an ok result.
  async prepare(config, rawInput, db, actor) {
    if (db === undefined) return null;
    const id = attachmentIdOf(db, rawInput);
    if (id)
      await db.mail?.attachment(
        db,
        id,
        actor?.type === "agent" ? actor.agent_id : undefined,
      );
    const file = id === null ? null : findAttachment(db, id);
    if (file === null) return null;
    const head =
      file.checked || config.files === undefined
        ? null
        : await getFileHead(config.files, file.content_key, SNIFF_BYTES);
    return {
      id: file.id,
      name: file.name,
      type: file.type,
      size: file.size,
      content_key: file.content_key,
      head,
    };
  },
  run(ctx, input, prepared) {
    if (ctx.actor.type !== "agent")
      return { status: "not_available", message_id: "A18" };
    const agentId = ctx.actor.agent_id;
    const found = fileOf(ctx.db, agentId, input.attachment_id);
    if (found === null) return { status: "not_found", message_id: "A07" };
    // A file kept before v2 is checked now, once, before anything else.
    if (!found.file.checked) {
      const head = prepared?.id === found.file.id ? prepared.head : null;
      if (head === null) return { status: "not_found", message_id: "A07" };
      const blocked = blockOf(found.file.name, found.file.type, head);
      markAttachmentChecked(ctx.db, found.file.id, blocked);
      found.file = { ...found.file, blocked, checked: true };
    }
    const access = attachmentAccess(
      { db: ctx.db, agentId, mail: found.mail, now: ctx.now },
      found.file,
    );
    switch (access.status) {
      case "withheld":
        return {
          status: "file_not_allowed",
          message_id: access.reason === "blocked" ? "A31" : "A32",
        };
      case "provided":
        return given(found.file, false);
      case "needs_approval":
        return askApproval(ctx, agentId, input, found.mail);
    }
  },
  resume(ctx, wait) {
    switch (wait.status) {
      case "waiting_approval":
        return resumeApproval(ctx, wait);
      case "done":
      case "waiting_arrival":
      case "not_arrived":
      case "expired":
      case "rejected":
      case "cancelled":
        return stillGiven(ctx, wait.agent_id, keptResult(wait.result));
    }
  },
  // A call again gets the file only while the agent may still have it.
  replay(ctx, _input, first) {
    if (ctx.actor.type !== "agent")
      return { status: "not_available", message_id: "A18" };
    return stillGiven(ctx, ctx.actor.agent_id, keptResult(first));
  },
  async finish(config, result, prepared, actor) {
    const data = result.data;
    if (
      result.status !== "ok" ||
      data === undefined ||
      prepared === null ||
      prepared.id !== data.attachment_id
    )
      return result;
    const inline =
      config.attachment_delivery !== "url" &&
      prepared.size <= ATTACHMENT_INLINE_MAX_BYTES &&
      config.files !== undefined;
    if (inline && config.files !== undefined) {
      const bytes = await getFile(config.files, prepared.content_key);
      if (bytes === null) return { status: "not_found", message_id: "A07" };
      return {
        ...result,
        file: {
          name: prepared.name,
          type: prepared.type,
          content_base64: toBase64(bytes),
        },
      };
    }
    // The link is checked against the clock of the Worker that serves it.
    const expiresAt = systemClock.now() + FILE_LINK_TTL_MS;
    if (config.issue_link && actor?.type !== "agent")
      return { status: "not_found", message_id: "A07" };
    const path =
      config.issue_link && actor?.type === "agent"
        ? await config.issue_link(actor, prepared.id, expiresAt)
        : await makeFileLinkPath(config.encryption_key, {
            content_key: prepared.content_key,
            name: prepared.name,
            type: prepared.type,
            expires_at: expiresAt,
          });
    return {
      ...result,
      message_id: "A33",
      file: {
        name: prepared.name,
        type: prepared.type,
        path,
        expires_at: expiresAt,
      },
    };
  },
  storedResult: stored,
};

/** Keep only the ID. Re-open metadata after authorization on a retry. */
function stored(result: OpResult<Output>) {
  const { status, message_id, data } = result;
  return data === undefined
    ? { status, message_id }
    : {
        status,
        message_id,
        data: {
          attachment_id: data.attachment_id,
        },
      };
}

/** The attachment a call is about: from its input, or from its wait. */
function attachmentIdOf(db: Db, rawInput: unknown): AttachmentId | null {
  const direct = z.object({ attachment_id: AttachmentId }).safeParse(rawInput);
  if (direct.success) return direct.data.attachment_id;
  const recall = z.object({ request_id: WaitId }).safeParse(rawInput);
  if (!recall.success) return null;
  const wait = findWait(db, recall.data.request_id);
  if (wait === null || wait.tool !== "get_attachment") return null;
  const kept = Input.safeParse(wait.input);
  return kept.success ? kept.data.attachment_id : null;
}

/**
 * A result given before, when the agent may still have the file now: the
 * mail is still in its reach and the rules and approvals still give the
 * file. Otherwise the file is not given again (8-3).
 */
function stillGiven(
  ctx: OperationContext,
  agentId: AgentId,
  kept: OpResult<KeptFile>,
): OpResult<Output> {
  if (kept.status !== "ok" || kept.data === undefined)
    return { status: kept.status, message_id: kept.message_id };
  const found = fileOf(ctx.db, agentId, kept.data.attachment_id);
  if (found === null) return ENDED_RESULTS.cancelled;
  const access = attachmentAccess(
    { db: ctx.db, agentId, mail: found.mail, now: ctx.now },
    found.file,
  );
  return access.status === "provided"
    ? given(found.file, kept.message_id === "A30")
    : ENDED_RESULTS.cancelled;
}

function given(file: AttachmentRow, isApproved: boolean): OpResult<Output> {
  return {
    status: "ok",
    data: {
      attachment_id: file.id,
      name: file.name,
      type: file.type,
      size: file.size,
    },
    message_id: isApproved ? "A30" : "A23",
  };
}

/**
 * Ask the user for the files of the mail. A request the agent already made
 * for the mail and that is still waiting is used again, so one mail makes one
 * request however many of its files the agent asks for.
 */
function askApproval(
  ctx: OperationContext,
  agentId: AgentId,
  input: Input,
  mail: MailRow,
): Waiting {
  const pending = findAttachmentApproval(
    ctx.db,
    agentId,
    mail.id,
    "pending",
    ctx.now,
  );
  const approvalId = pending?.id ?? newId(ApprovalId);
  const expiresAt = pending?.expires_at ?? ctx.now + ATTACHMENT_APPROVAL_TTL_MS;
  if (pending === null) {
    insertApproval(ctx.db, {
      id: approvalId,
      agent_id: agentId,
      kind: "attachment",
      target_id: mail.id,
      operation: null,
      operation_input: null,
      status: "pending",
      created_at: ctx.now,
      expires_at: expiresAt,
      decided_at: null,
    });
    ctx.notify({ kind: "approval_request", approval_id: approvalId });
  }
  const waitId = newId(WaitId);
  insertWait(ctx.db, {
    id: waitId,
    agent_id: agentId,
    tool: "get_attachment",
    input,
    status: "waiting_approval",
    approval_id: approvalId,
    result: null,
    started_at: ctx.now,
    expires_at: expiresAt,
  });
  return {
    waiting: {
      wait_id: waitId,
      status: "waiting_approval",
      wake_on: [`wait:${waitId}`],
      until: expiresAt,
    },
  };
}

function resumeApproval(ctx: OperationContext, wait: WaitRow): Step<Output> {
  const approval = findApproval(ctx.db, ApprovalId.parse(wait.approval_id));
  if (approval === null) throw new Error("A wait has no approval request.");
  if (approval.status === "pending") {
    if (approval.expires_at <= ctx.now) {
      expireApproval(ctx, approval);
      return ENDED_RESULTS.expired;
    }
    return {
      waiting: {
        wait_id: wait.id,
        status: "waiting_approval",
        wake_on: [`wait:${wait.id}`],
        until: approval.expires_at,
      },
    };
  }
  // Rejecting, expiring, and cancelling end the waits too, so a wait still
  // open is on an approved request. The agent may have lost the mail or the
  // user may have withheld the sender since: checked again (8-3).
  if (approval.status !== "approved")
    throw new Error("A decided request left its wait open.");
  const input = Input.parse(wait.input);
  const found = fileOf(ctx.db, wait.agent_id, input.attachment_id);
  const access =
    found === null
      ? null
      : attachmentAccess(
          {
            db: ctx.db,
            agentId: wait.agent_id,
            mail: found.mail,
            now: ctx.now,
          },
          found.file,
        );
  if (found === null || access?.status !== "provided") {
    endWait(ctx.db, wait.id, "cancelled", ENDED_RESULTS.cancelled);
    return ENDED_RESULTS.cancelled;
  }
  const result = given(found.file, true);
  endWait(ctx.db, wait.id, "done", stored(result));
  return result;
}

const KeptFile = z.object({ attachment_id: AttachmentId });
type KeptFile = z.infer<typeof KeptFile>;

function keptResult(value: unknown): OpResult<KeptFile> {
  const { status, message_id, data } = storedResultOf(value);
  const kept = KeptFile.optional().parse(data);
  return kept === undefined
    ? { status, message_id }
    : { status, message_id, data: kept };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk)
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}
