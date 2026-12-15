import { logEvent as logDispatch } from "../../shared/logger";
import { atSendLimit, claimSend } from "../../store/send-budget";
// send_mail: send a plain-text email from one of the agent's active dedicated
// addresses (Email Service), or from a personal address it is allowed to send
// from (the mail service of that address, Gmail). Checks scope, attachment
// rules, send rules, daily recipient limit, and attachment approval mode.
// External R2 uploads and sending run outside SQLite transactions via
// afterCommit.
// See docs/04_design/02_internal/03_processing_logic.md「7. メールを送る（`send_mail`）」 and
// docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」「3-7. 送るメールの添付ファイル」
import { z } from "zod";
import { blockOf, isBlockedAttachment } from "../../shared/file-safety";
import type {
  OutgoingEmailAttachment,
  OutgoingEmailPayload,
  SendMailOutcome,
} from "../../external/email-service";
import type { SendAttachmentMode } from "../../shared/codes";
import {
  OUTGOING_ATTACHMENTS_MAX_BYTES,
  SEND_APPROVAL_TTL_MS,
} from "../../shared/config";
import {
  AddressId,
  AgentId,
  ApprovalId,
  AttachmentId,
  MailId,
  OutgoingAttachmentId,
  OutgoingMailId,
  WaitId,
  newId,
  randomPart,
} from "../../shared/ids";
import { decryptSecret, importSecretKey } from "../../shared/crypto";
import { RequestKey } from "../../shared/inputs";
import {
  findAddress,
  isAddressOwner,
  type AddressRow,
} from "../../store/addresses";
import { findAgent } from "../../store/agents";
import { endWaits } from "../approvals/approvals";
import {
  decideApproval,
  findApproval,
  insertApproval,
} from "../../store/approval-requests";
import type { Db } from "../../store/db";
import { getFile, outgoingAttachmentKey, putFile } from "../../store/files";
import {
  expireSending,
  findMailConnectionByAddress,
} from "../../store/mail-connections";
import {
  findAttachment,
  findMail,
  findVisibleMail,
  hasAnswerableMailFrom,
  markAttachmentChecked,
} from "../../store/mails";
import {
  countSentRecipientsSince,
  findOutgoingMail,
  insertOutgoingAttachment,
  insertOutgoingMail,
  listOutgoingAttachments,
  markOutgoingMailSent,
  updateOutgoingMailStatus,
} from "../../store/outgoing-mails";
import { hasPersonalSender } from "../../store/personal-senders";
import { updateRequestKeyResult } from "../../store/request-keys";
import {
  allRecipientsAllowed,
  listSendRules,
  listSendRulesForPersonalAddress,
  type SendRuleRow,
} from "../../store/send-rules";
import type { OpResult } from "../../shared/types";
import { getUser } from "../../store/users";
import { insertWait } from "../../store/waits";
import { buildMime } from "./build-mime";
import { SEND_SECRET_CONTEXT } from "../connections/connect-sending";
import { attachmentAccess } from "../mails/attachment-access";
import type {
  AfterCommitEnv,
  OperationContext,
  OperationDefinition,
} from "../core/operation";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RECIPIENTS = 50;
const MAX_ATTACHMENTS = 20;
const MAX_SUBJECT_LENGTH = 200;
const MAX_BODY_LENGTH = 100_000;
const ATTACHMENT_LIMIT_LABEL = "18MB";

const EMAIL_PATTERN =
  /^[^\s@<>(),;:\\"[\]]+@[^\s@<>(),;:\\"[\]]+\.[^\s@<>(),;:\\"[\]]+$/;

const EmailAddressInput = z
  .string()
  .trim()
  .toLowerCase()
  .refine(
    (v) => !v.includes("\r") && !v.includes("\n") && EMAIL_PATTERN.test(v),
    { message: "Must be a valid email address." },
  );

const UploadedAttachmentInput = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((v) => !v.includes("\r") && !v.includes("\n")),
  type: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((v) => !v.includes("\r") && !v.includes("\n")),
  content_base64: z.string(),
});

/** A file the agent got with get_attachment, forwarded by its ID. */
const ForwardedAttachmentInput = z.strictObject({
  attachment_id: AttachmentId,
});

const OutgoingAttachmentInput = z.union([
  UploadedAttachmentInput,
  ForwardedAttachmentInput,
]);

export const SendMailInput = z
  .strictObject({
    from_address_id: AddressId,
    to: z.array(EmailAddressInput).min(1).max(MAX_RECIPIENTS),
    cc: z.array(EmailAddressInput).max(MAX_RECIPIENTS).default([]),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SUBJECT_LENGTH)
      .refine((v) => !v.includes("\r") && !v.includes("\n")),
    body: z.string().max(MAX_BODY_LENGTH),
    reply_to_mail_id: MailId.optional(),
    attachments: z
      .array(OutgoingAttachmentInput)
      .max(MAX_ATTACHMENTS)
      .default([]),
    request_key: RequestKey,
  })
  .refine((v) => v.to.length + v.cc.length <= MAX_RECIPIENTS, {
    path: ["cc"],
    message: "Total recipients in to and cc must be 50 or fewer.",
  });

export type SendMailInput = z.output<typeof SendMailInput>;
export type SendMailOutput = { outgoing_id: OutgoingMailId };

type DecodedAttachment = {
  id: OutgoingAttachmentId;
  name: string;
  type: string;
  content_key: string;
  bytes: Uint8Array;
};

type SendMailCarrier = {
  privateMail?: {
    id: OutgoingMailId;
    files: OutgoingAttachmentId[];
    save: (db: Db) => void;
  };
  /**
   * The content of received files the call forwards, read before the
   * transaction. run checks that the agent may have each one.
   */
  forwarded?: Map<AttachmentId, Uint8Array>;
  /**
   * Received files not read, because with the files before them they would
   * pass the size limit. Their stored size says so without reading them.
   */
  overLimit?: Set<AttachmentId>;
  uploads?: DecodedAttachment[];
  pending?: { approvalId: ApprovalId; outgoingId: OutgoingMailId };
  direct?: {
    outgoing_id: OutgoingMailId;
    agent_id: AgentId;
    request_key: string;
  };
};

type AttachedFile = { name: string; type: string; bytes: Uint8Array };

/** A file the agent sends itself: executables are refused. */
function uploadedFile(
  file: z.output<typeof UploadedAttachmentInput>,
): AttachedFile | OpResult<never> {
  if (isBlockedAttachment(file.name, file.type))
    return { status: "file_not_allowed", message_id: "A12" };
  const bytes = decodeBase64Strict(file.content_base64);
  if (bytes === null)
    return {
      status: "invalid_input",
      message_id: "A08",
      message_params: { field: "attachments" },
    };
  return { name: file.name, type: file.type, bytes };
}

const tooLarge = {
  status: "file_too_large",
  message_id: "A11",
  message_params: { limit: ATTACHMENT_LIMIT_LABEL },
} as const satisfies OpResult<never>;

/**
 * A received file the agent forwards: only one get_attachment would give it
 * now. Anything else looks as if it does not exist (data exchange 3-7).
 */
function forwardedFile(
  ctx: OperationContext,
  agentId: AgentId,
  attachmentId: AttachmentId,
  carrier: SendMailCarrier,
): AttachedFile | OpResult<never> {
  const notFound = { status: "not_found", message_id: "A07" } as const;
  const file = findAttachment(ctx.db, attachmentId);
  const mail =
    file === null ? null : findVisibleMail(ctx.db, agentId, file.mail_id);
  const bytes = carrier.forwarded?.get(attachmentId);
  if (file === null || mail === null) return notFound;
  // Files before it in the call were checked first and may be sent, so the
  // limit is what stops this one. Its size is shown with its mail anyway.
  if (carrier.overLimit?.has(attachmentId) === true) return tooLarge;
  if (bytes === undefined) return notFound;
  // A file kept before v2 is checked now, once, before it is sent on.
  const checked = file.checked
    ? file
    : { ...file, blocked: blockOf(file.name, file.type, bytes), checked: true };
  if (!file.checked) markAttachmentChecked(ctx.db, file.id, checked.blocked);
  const access = attachmentAccess(
    { db: ctx.db, agentId, mail, now: ctx.now },
    checked,
  );
  return access.status === "provided"
    ? { name: file.name, type: file.type, bytes }
    : notFound;
}

/** Decode standard base64 strictly, returning null for malformed input. */
export function decodeBase64Strict(input: string): Uint8Array | null {
  const compact = input.replace(/\s+/g, "");
  if (compact === "") return new Uint8Array(0);
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return null;
  }
  try {
    const binary = atob(compact);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Whether an agent may send from the given address: an active dedicated
 * address it owns, or a personal address whose mail is still connected and
 * that the user allowed it to send from. Whether sending is connected is
 * checked apart (isSendingCut), because that has its own answer.
 */
export function sendableAddress(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): AddressRow | null {
  const address = findAddress(db, addressId);
  if (address === null) return null;
  if (address.kind === "dedicated") {
    return address.status === "active" && isAddressOwner(db, agentId, addressId)
      ? address
      : null;
  }
  if (address.status !== "active") return null;
  const connection = findMailConnectionByAddress(db, addressId);
  return connection !== null &&
    connection.status !== "disconnected" &&
    hasPersonalSender(db, agentId, addressId)
    ? address
    : null;
}

export function canSendFromAddress(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): boolean {
  return sendableAddress(db, agentId, addressId) !== null;
}

/** Whether sending from a personal address is cut off (send_disconnected). */
export function isSendingCut(db: Db, addressId: AddressId): boolean {
  if (findAddress(db, addressId)?.kind !== "personal") return false;
  return (
    findMailConnectionByAddress(db, addressId)?.send_status !== "connected"
  );
}

/** How sending went. A personal address can also be cut off. */
export type DeliveryOutcome =
  | { kind: "unknown" }
  | { kind: "limited" }
  | SendMailOutcome
  | { kind: "disconnected" };

/**
 * Decide whether an outgoing mail requires user approval (processing logic 7):
 * 1. Any recipient in to/cc is outside the sender's send_rules.
 * 2. Adding this mail's recipient count exceeds the agent's daily_send_limit.
 * 3. Attachments are present and the agent's send_attachment mode is "always".
 */
export function needsSendApproval(params: {
  recipients: readonly string[];
  rules: readonly Pick<SendRuleRow, "recipient">[];
  sentToday: number;
  dailySendLimit: number;
  hasAttachments: boolean;
  sendAttachmentMode: SendAttachmentMode;
}): boolean {
  if (!allRecipientsAllowed(params.recipients, params.rules)) return true;
  if (params.sentToday + params.recipients.length > params.dailySendLimit) {
    return true;
  }
  if (params.hasAttachments && params.sendAttachmentMode === "always") {
    return true;
  }
  return false;
}

function dedupeRecipients(
  to: readonly string[],
  cc: readonly string[],
): { to: string[]; cc: string[]; all: string[] } {
  const seen = new Set<string>();
  const uniqueTo: string[] = [];
  for (const addr of to) {
    if (seen.has(addr)) continue;
    seen.add(addr);
    uniqueTo.push(addr);
  }
  const uniqueCc: string[] = [];
  for (const addr of cc) {
    if (seen.has(addr)) continue;
    seen.add(addr);
    uniqueCc.push(addr);
  }
  return { to: uniqueTo, cc: uniqueCc, all: [...uniqueTo, ...uniqueCc] };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

function parseReferencesJson(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const parsed = z.array(z.string()).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/**
 * Deliver a stored outgoing mail via the configured EmailSender (outside any
 * SQLite transaction). Shared by direct send_mail and approved send approvals.
 */
export async function deliverOutgoingMail(
  env: AfterCommitEnv,
  outgoingId: OutgoingMailId,
  inMemoryAttachments?: readonly DecodedAttachment[],
): Promise<DeliveryOutcome> {
  try {
    return await dispatch(env, outgoingId, inMemoryAttachments);
  } catch {
    // No provider call was made. Provider exceptions are handled at handoff.
    return { kind: "failed" };
  }
}
async function dispatch(
  env: AfterCommitEnv,
  outgoingId: OutgoingMailId,
  inMemoryAttachments?: readonly DecodedAttachment[],
): Promise<DeliveryOutcome> {
  const details = env.commit((ctx) => {
    const outgoing = findOutgoingMail(ctx.db, outgoingId);
    if (outgoing === null) return null;
    const sender = findAddress(ctx.db, outgoing.from_address_id);
    if (sender === null) return null;
    const replyMail =
      outgoing.reply_to_mail_id === null
        ? null
        : findMail(ctx.db, outgoing.reply_to_mail_id);
    const attachmentRows = listOutgoingAttachments(ctx.db, outgoing.id);
    return { outgoing, sender, replyMail, attachmentRows };
  });
  if (details === null) return { kind: "failed" };

  const attachments: OutgoingEmailAttachment[] = [];
  if (inMemoryAttachments !== undefined) {
    for (const file of inMemoryAttachments) {
      attachments.push({
        filename: file.name,
        type: file.type,
        content: file.bytes,
      });
    }
  } else if (details.attachmentRows.length > 0) {
    if (env.config.files === undefined) return { kind: "failed" };
    for (const row of details.attachmentRows) {
      const bytes = await getFile(env.config.files, row.content_key);
      if (bytes === null) return { kind: "failed" };
      attachments.push({ filename: row.name, type: row.type, content: bytes });
    }
  }

  const replyReferences =
    details.replyMail === null
      ? undefined
      : [
          ...parseReferencesJson(details.replyMail.references),
          ...(details.replyMail.message_id === null
            ? []
            : [details.replyMail.message_id]),
        ];

  const payload: OutgoingEmailPayload = {
    from: details.sender.address,
    to: details.outgoing.to,
    cc: details.outgoing.cc,
    subject: details.outgoing.subject,
    text: details.outgoing.body,
    in_reply_to: details.replyMail?.message_id ?? null,
    ...(replyReferences === undefined ? {} : { references: replyReferences }),
    ...(attachments.length === 0 ? {} : { attachments }),
  };
  if (details.sender.kind === "personal")
    return deliverPersonal(
      env,
      details.outgoing.id,
      details.sender.id,
      payload,
    );
  if (env.config.emailSender === undefined) return { kind: "failed" };
  const hosted = env.config.limits?.edition === "hosted";
  const blocked = env.commit((ctx) => {
    if (hosted && !stillSendable(ctx.db, outgoingId)) return "failed";
    if (!claimSend(ctx, outgoingId)) return "limited";
    if (hosted) updateOutgoingMailStatus(ctx.db, outgoingId, "unknown");
    return null;
  });
  if (blocked) return { kind: blocked };
  if (!hosted) {
    try {
      return await env.config.emailSender.send(payload);
    } catch {
      return { kind: "unknown" };
    }
  }
  try {
    logDispatch("hosted_dispatch", { count: 1 });
    const outcome = await env.config.emailSender.send(payload);
    return outcome.kind === "sent" ? outcome : { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  }
}

function stillSendable(db: Db, id: OutgoingMailId) {
  const current = findOutgoingMail(db, id);
  return (
    !!current &&
    current.status === "waiting" &&
    findAgent(db, current.agent_id)?.status === "active" &&
    canSendFromAddress(db, current.agent_id, current.from_address_id)
  );
}

/**
 * Send from a personal address with its mail service. A key the service no
 * longer takes marks sending as cut off.
 */
async function deliverPersonal(
  env: AfterCommitEnv,
  outgoingId: OutgoingMailId,
  addressId: AddressId,
  payload: OutgoingEmailPayload,
): Promise<DeliveryOutcome> {
  const sender = env.config.personalSender;
  if (sender === undefined) return { kind: "failed" };
  const connection = env.commit((ctx) =>
    findMailConnectionByAddress(ctx.db, addressId),
  );
  if (
    connection === null ||
    connection.send_status !== "connected" ||
    connection.send_secret === null
  )
    return { kind: "disconnected" };
  const key = await importSecretKey(env.config.encryption_key);
  const refreshToken = await decryptSecret(
    key,
    new Uint8Array(connection.send_secret),
    env.config.limits?.edition === "hosted"
      ? SEND_SECRET_CONTEXT + ":" + addressId
      : SEND_SECRET_CONTEXT,
  );
  const messageId = `<${outgoingId}@${env.config.address_domain}>`;
  const raw = buildMime({
    ...payload,
    message_id: messageId,
    date: env.clock.now(),
    boundary: randomPart(32),
  });
  if (env.config.limits?.edition === "hosted") {
    const blocked = env.commit((ctx) => {
      if (isSendingCut(ctx.db, addressId)) return "disconnected";
      if (!stillSendable(ctx.db, outgoingId)) return "failed";
      updateOutgoingMailStatus(ctx.db, outgoingId, "unknown");
      return null;
    });
    if (blocked) return { kind: blocked };
  }
  let outcome;
  try {
    outcome = await sender.send({
      refresh_token: refreshToken,
      raw,
      large: (payload.attachments ?? []).length > 0,
    });
  } catch {
    return { kind: "unknown" };
  }
  if (outcome.kind === "sent") return { kind: "sent", message_id: messageId };
  if (outcome.kind === "disconnected") {
    env.commit((ctx) => {
      // Told once, when it goes from connected to cut off.
      if (expireSending(ctx.db, connection.id))
        ctx.notify({ kind: "send_disconnected" });
    });
  }
  return outcome;
}

export const sendMail: OperationDefinition<
  SendMailInput,
  SendMailOutput,
  SendMailCarrier
> = {
  name: "send_mail",
  actors: ["agent"],
  writes: true,
  recall: true,
  input: SendMailInput,
  tier: () => 1,
  inScope(ctx, input) {
    if (ctx.actor.type !== "agent") return false;
    if (!canSendFromAddress(ctx.db, ctx.actor.agent_id, input.from_address_id))
      return false;
    if (
      input.reply_to_mail_id !== undefined &&
      findVisibleMail(ctx.db, ctx.actor.agent_id, input.reply_to_mail_id) ===
        null
    ) {
      return false;
    }
    return true;
  },
  async prepare(config, rawInput, db, actor, now = 0) {
    const parsed = SendMailInput.safeParse(rawInput);
    if (db?.mail) {
      if (!parsed.success || actor?.type !== "agent") return {};
      if (
        findAddress(db, parsed.data.from_address_id)?.kind === "dedicated" &&
        canSendFromAddress(db, actor.agent_id, parsed.data.from_address_id)
      ) {
        const { all } = dedupeRecipients(parsed.data.to, parsed.data.cc);
        await db.mail.prepareReplies(db, all, (sender) =>
          hasAnswerableMailFrom(db, actor.agent_id, sender, now),
        );
      }
      if (parsed.data.reply_to_mail_id)
        await db.mail.one(
          db,
          parsed.data.reply_to_mail_id,
          true,
          actor.agent_id,
        );
      for (const file of parsed.data.attachments)
        if ("attachment_id" in file)
          await db.mail.attachment(db, file.attachment_id, actor.agent_id);
    }
    const ids = z
      .object({
        attachments: z.array(z.unknown()).optional(),
      })
      .safeParse(rawInput);
    if (!ids.success || db === undefined || config.files === undefined)
      return {};
    const forwarded = new Map<AttachmentId, Uint8Array>();
    const overLimit = new Set<AttachmentId>();
    let total = 0;
    for (const item of ids.data.attachments ?? []) {
      const parsed = ForwardedAttachmentInput.safeParse(item);
      if (!parsed.success) continue;
      const file = findAttachment(db, parsed.data.attachment_id);
      if (file === null) continue;
      total += file.size;
      if (total > OUTGOING_ATTACHMENTS_MAX_BYTES) {
        overLimit.add(file.id);
        continue;
      }
      const bytes = await getFile(config.files, file.content_key);
      if (bytes !== null) forwarded.set(file.id, bytes);
    }
    if (db.mail && parsed.success && actor?.type === "agent") {
      const input = parsed.data;
      const id = newId(OutgoingMailId);
      const files = [];
      for (const item of input.attachments) {
        const file =
          "attachment_id" in item
            ? findAttachment(db, item.attachment_id)
            : item;
        if (!file) return { forwarded, overLimit };
        files.push({
          id: newId(OutgoingAttachmentId),
          name: file.name,
          type: file.type,
        });
      }
      const { to, cc } = dedupeRecipients(input.to, input.cc);
      const save = await db.mail.outgoing.prepare(
        {
          id,
          agent_id: actor.agent_id,
          from_address_id: input.from_address_id,
        },
        { to, cc, subject: input.subject },
        { body: input.body, files },
      );
      return {
        forwarded,
        overLimit,
        privateMail: { id, files: files.map((f) => f.id), save },
      };
    }
    return { forwarded, overLimit };
  },
  run(ctx, input, carrier) {
    if (ctx.actor.type !== "agent") {
      return { status: "not_available", message_id: "A18" };
    }
    const agent = findAgent(ctx.db, ctx.actor.agent_id);
    const sender = findAddress(ctx.db, input.from_address_id);
    if (agent === null || sender === null) {
      return { status: "not_found", message_id: "A07" };
    }
    if (ctx.sendingPaused)
      return { status: "not_available", message_id: "A36" };
    if (sender.kind === "dedicated" && atSendLimit(ctx))
      return { status: "rate_limited", message_id: "A34" };
    if (isSendingCut(ctx.db, sender.id)) {
      return { status: "send_disconnected", message_id: "A19" };
    }

    // Files are kept under the user, so all of a user's files can be found
    // by one prefix. Agents are registered only after the user exists.
    const user = getUser(ctx.db);
    if (user === null) throw new Error("No user.");

    // 2. Validate attachments (executable blocklist + total size cap).
    if (
      ctx.limits.edition === "hosted" &&
      (!ctx.db.mail || !carrier.privateMail)
    )
      return { status: "not_found", message_id: "A07" };
    const outgoingId = carrier.privateMail?.id ?? newId(OutgoingMailId);
    const decodedAttachments: DecodedAttachment[] = [];
    let totalBytes = 0;
    for (const item of input.attachments) {
      const file =
        "attachment_id" in item
          ? forwardedFile(ctx, agent.id, item.attachment_id, carrier)
          : uploadedFile(item);
      if ("status" in file) return file;
      const { bytes } = file;
      totalBytes += bytes.length;
      if (totalBytes > OUTGOING_ATTACHMENTS_MAX_BYTES) return tooLarge;
      const attId =
        carrier.privateMail?.files[decodedAttachments.length] ??
        newId(OutgoingAttachmentId);
      decodedAttachments.push({
        id: attId,
        name: file.name,
        type: file.type,
        content_key: outgoingAttachmentKey(user.id, outgoingId, attId),
        bytes,
      });
    }

    const recipients = dedupeRecipients(input.to, input.cc);
    const senderDomain = sender.address.slice(
      sender.address.lastIndexOf("@") + 1,
    );
    const retentionDays =
      ctx.limits.edition === "hosted"
        ? Math.min(
            user.retention_days ?? Infinity,
            ctx.limits.limits.retention_days,
          )
        : user.retention_days;

    // 3. Create outgoing_mails row in "waiting" status.
    insertOutgoingMail(ctx.db, {
      id: outgoingId,
      agent_id: agent.id,
      from_address_id: sender.id,
      to: recipients.to,
      cc: recipients.cc,
      recipient_count: recipients.all.length,
      subject: input.subject,
      body: input.body,
      message_id: `<${outgoingId}@${senderDomain}>`,
      reply_to_mail_id: input.reply_to_mail_id ?? null,
      status: "waiting",
      created_at: ctx.now,
      sent_at: null,
      delete_at:
        retentionDays === null ? null : ctx.now + retentionDays * DAY_MS,
    });
    for (const file of decodedAttachments) {
      insertOutgoingAttachment(ctx.db, {
        id: file.id,
        outgoing_mail_id: outgoingId,
        name: file.name,
        type: file.type,
        size: file.bytes.length,
        content_key: file.content_key,
      });
    }
    carrier.privateMail?.save(ctx.db);
    if (decodedAttachments.length > 0) {
      carrier.uploads = decodedAttachments;
    }

    // 4. Decide whether approval is required.
    // A personal address with no range needs approval for every recipient.
    // From a dedicated address, a reply to a sender the agent may read, whose
    // mail was verified and has no suspicious signs, is within the range too.
    const rules =
      sender.kind === "personal"
        ? listSendRulesForPersonalAddress(ctx.db, agent.id, sender.id)
        : [
            ...listSendRules(ctx.db, agent.id, "dedicated"),
            ...recipients.all
              .filter((to) =>
                hasAnswerableMailFrom(ctx.db, agent.id, to, ctx.now),
              )
              .map((to) => ({ recipient: to })),
          ];
    const utcDayStart = ctx.now - (ctx.now % DAY_MS);
    const sentToday = countSentRecipientsSince(ctx.db, agent.id, utcDayStart);
    const requireApproval = needsSendApproval({
      recipients: recipients.all,
      rules,
      sentToday,
      dailySendLimit: agent.daily_send_limit,
      hasAttachments: decodedAttachments.length > 0,
      sendAttachmentMode: agent.send_attachment,
    });

    if (requireApproval) {
      const approvalId = newId(ApprovalId);
      const expiresAt = ctx.now + SEND_APPROVAL_TTL_MS;
      insertApproval(ctx.db, {
        id: approvalId,
        agent_id: agent.id,
        kind: "send",
        target_id: outgoingId,
        operation: null,
        operation_input: null,
        status: "pending",
        created_at: ctx.now,
        expires_at: expiresAt,
        decided_at: null,
      });
      carrier.pending = { approvalId, outgoingId };
      ctx.notify({ kind: "approval_request", approval_id: approvalId });
      const waitId = newId(WaitId);
      insertWait(ctx.db, {
        id: waitId,
        agent_id: agent.id,
        tool: "send_mail",
        input: { outgoing_id: outgoingId },
        status: "waiting_approval",
        approval_id: approvalId,
        result: null,
        started_at: ctx.now,
        expires_at: expiresAt,
      });
      // TODO(#51): send the approval notice (N03, or N09 from a personal address).
      return {
        waiting: {
          wait_id: waitId,
          status: "waiting_approval",
          wake_on: [`wait:${waitId}`],
          until: expiresAt,
        },
      };
    }

    // 5. No approval needed: schedule delivery in afterCommit.
    carrier.direct = {
      outgoing_id: outgoingId,
      agent_id: agent.id,
      request_key: input.request_key,
    };
    if (ctx.db.mail) return { status: "send_failed", message_id: "A35" };
    return {
      status: "ok",
      data: { outgoing_id: outgoingId },
      message_id: "A23",
    };
  },
  async afterCommit(env, step, carrier) {
    let uploaded = true;
    try {
      for (const file of carrier.uploads ?? []) {
        if (!env.config.files) throw Error("Missing file store");
        await putFile(
          env.config.files,
          file.content_key,
          toArrayBuffer(file.bytes),
        );
      }
    } catch {
      uploaded = false;
    }
    if (!uploaded && carrier.pending) {
      const { approvalId, outgoingId } = carrier.pending;
      const failure = { status: "send_failed", message_id: "A15" } as const;
      env.commit((ctx) => {
        const approval = findApproval(ctx.db, approvalId);
        if (
          !approval ||
          !decideApproval(ctx.db, approvalId, "cancelled", ctx.now)
        )
          return;
        updateOutgoingMailStatus(ctx.db, outgoingId, "failed");
        endWaits(ctx, approval, "done", failure);
      });
      return failure;
    }
    if (carrier.direct === undefined) return step;
    const { outgoing_id, agent_id, request_key } = carrier.direct;
    const outcome: DeliveryOutcome = uploaded
      ? await deliverOutgoingMail(env, outgoing_id, carrier.uploads)
      : { kind: "failed" };
    const finalResult =
      outcome.kind === "sent"
        ? ({
            status: "ok",
            data: { outgoing_id },
            message_id: "A23",
          } as const)
        : outcome.kind === "unknown"
          ? ({ status: "send_failed", message_id: "A35" } as const)
          : outcome.kind === "limited"
            ? ({ status: "rate_limited", message_id: "A34" } as const)
            : outcome.kind === "disconnected"
              ? ({ status: "send_disconnected", message_id: "A19" } as const)
              : ({ status: "send_failed", message_id: "A15" } as const);

    env.commit((ctx) => {
      if (outcome.kind === "sent") {
        markOutgoingMailSent(ctx.db, outgoing_id, outcome.message_id, ctx.now);
      } else {
        updateOutgoingMailStatus(
          ctx.db,
          outgoing_id,
          outcome.kind === "unknown" ? "unknown" : "failed",
        );
      }
      updateRequestKeyResult(ctx.db, agent_id, request_key, finalResult);
    });
    return finalResult;
  },
  storedResult(result) {
    return result.status === "ok" && result.data !== undefined
      ? {
          status: result.status,
          data: { outgoing_id: result.data.outgoing_id },
          message_id: result.message_id,
        }
      : { status: result.status, message_id: result.message_id };
  },
};
