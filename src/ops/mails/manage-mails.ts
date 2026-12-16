// Human-only mail & quarantine operations for S11 Mail screen and S05
// Quarantine tab: list_all_mails, read_any_mail, add_service_domain,
// release_quarantined, discard_quarantined, and restore_quarantined.
// See docs/04_design/01_external/04_crud.md「2-1」「2-2」 and
// docs/04_design/02_internal/04_screen_detail.md「3-3. S11 メール」「3-5. S05 隔離」
import { frameKey } from "../../store/personal-key";
import { filesFor } from "../../store/personal-files";
import { z } from "zod";
import { systemClock, type Clock } from "../../shared/clock";
import { CODE_TTL_MS } from "../../shared/config";
import {
  encryptSecret,
  importSecretKey,
  signHmacHex,
  verifyHmacHex,
} from "../../shared/crypto";
import {
  AttachmentId,
  AuditLogId,
  CodeId,
  MailId,
  OutgoingAttachmentId,
  OutgoingMailId,
  newId,
  type ServiceId,
} from "../../shared/ids";
import { sanitizeMailHtml } from "../../shared/sanitize-html";
import {
  AnyMailId,
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenMailItem,
  type ScreenOutput,
} from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import { findAddress } from "../../store/addresses";
import { findAgent } from "../../store/agents";
import {
  findPendingApprovalForMail,
  findPendingApprovalForOutgoingMail,
  listPendingMailApprovalTargets,
} from "../../store/approval-requests";
import { insertAuditLog } from "../../store/audit-logs";
import {
  assignServiceToPendingCodes,
  codeContext,
  insertCode,
} from "../../store/codes";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";
import { getFile } from "../../store/files";
import { listLedgerEntriesByAddress } from "../../store/ledger-entries";
import {
  findAttachment,
  findMail,
  listAttachmentsByMail,
  listReadableAgentsForMail,
  listScreenMails,
  markMailRead,
  restoreDeletedMail,
  setMailHiddenFromAgents,
  softDeleteMail,
  updateMailStatus,
  type ScreenMailRow,
} from "../../store/mails";
import {
  findOutgoingAttachment,
  findOutgoingMail,
  listOutgoingAttachments,
  listScreenOutgoingMails,
  prepareSentPage,
  restoreDeletedOutgoingMail,
  softDeleteOutgoingMail,
  type ScreenOutgoingRow,
} from "../../store/outgoing-mails";
import {
  findService,
  findServiceIdByDomain,
  insertServiceDomain,
  listServiceDomains,
  overlapsOtherService,
} from "../../store/services";
import { getUser } from "../../store/users";
import { findLoginLinks, findMailCode } from "../receive/extract-codes";
import { Cursor, encodeCursor } from "../core/inputs";
import { approvalItemOf } from "../approvals/list-approvals";
import { checkSessionInStore } from "../auth/login";
import { parseMailContent } from "../receive/mail-content";
import { screenAgentAvatarOf } from "../agents/manage-agents";
import type {
  OperationConfig,
  OperationContext,
  OperationDefinition,
} from "../core/operation";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAIL_HTML_TOKEN_TTL_MS = 10 * 60 * 1000;
const MailCursor = Cursor.pipe(
  z.object({ at: z.number().int(), id: AnyMailId }),
);

function mailHtmlTokenPayload(
  mailId: string,
  allowImages: boolean,
  exp: number,
): string {
  return `mail-html:v1:${mailId}:${allowImages ? "1" : "0"}:${exp}`;
}

/**
 * Signed same-origin path for rendering sanitized HTML mail inside a sandboxed
 * iframe with its own independent CSP (so safe inline styles work while the
 * outer SPA stays on `style-src 'self'`).
 */
export async function mailHtmlFramePath(
  encryptionKey: string,
  mailId: MailId,
  allowImages: boolean,
  clock: Clock = systemClock,
): Promise<string> {
  const exp = clock.now() + MAIL_HTML_TOKEN_TTL_MS;
  const sig = await signHmacHex(
    encryptionKey,
    mailHtmlTokenPayload(mailId, allowImages, exp),
  );
  return `/api/mail-html/${mailId}?images=${allowImages ? "1" : "0"}&exp=${exp}&sig=${sig}`;
}

export type MailHtmlLookupOutcome =
  { kind: "not_found" } | { kind: "ok"; raw_key: string };

export type MailHtmlDownloadOutcome =
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "ok"; html: string; allow_images: boolean };

/** Locate the R2 raw mail key for a signed HTML frame request inside DataStore. */
export function findMailRawKeyForHtmlInStore(
  deps: { db: Db },
  input: { mail_id: string },
): MailHtmlLookupOutcome {
  const parsed = MailId.safeParse(input.mail_id);
  if (!parsed.success) return { kind: "not_found" };
  const mail = findMail(deps.db, parsed.data);
  if (mail === null) return { kind: "not_found" };
  return { kind: "ok", raw_key: mail.raw_key };
}

/** Verify a signed mail HTML frame token and return the sanitized HTML document. */
export async function downloadMailHtml(
  env: Env,
  input: {
    mail_id: string;
    images: string | null;
    exp: string | null;
    sig: string | null;
    clock?: Clock;
  },
): Promise<MailHtmlDownloadOutcome> {
  if (input.images !== "0" && input.images !== "1") {
    return { kind: "unauthorized" };
  }
  if (input.exp === null || !/^\d{1,16}$/.test(input.exp)) {
    return { kind: "unauthorized" };
  }
  if (input.sig === null) return { kind: "unauthorized" };
  const exp = Number(input.exp);
  const now = (input.clock ?? systemClock).now();
  if (!Number.isSafeInteger(exp) || exp < now) {
    return { kind: "unauthorized" };
  }
  const allowImages = input.images === "1";
  const valid = await verifyHmacHex(
    await frameKey(env),
    mailHtmlTokenPayload(input.mail_id, allowImages, exp),
    input.sig,
  );
  if (!valid) return { kind: "unauthorized" };

  const lookup = await getDataStore(env).findMailRawKeyForHtml({
    mail_id: input.mail_id,
  });
  if (lookup.kind !== "ok") return lookup;
  const raw = await getFile(filesFor(env), lookup.raw_key);
  if (raw === null) return { kind: "not_found" };
  const content = await parseMailContent(raw);
  if (content.html === undefined || content.html === null) {
    return { kind: "not_found" };
  }
  const sanitized = sanitizeMailHtml(content.html, {
    allowExternalImages: allowImages,
  });
  return {
    kind: "ok",
    html: sanitized.html,
    allow_images: allowImages,
  };
}

function senderDomainOf(fromAddress: string): string {
  const at = fromAddress.lastIndexOf("@");
  return at === -1 ? "" : fromAddress.slice(at + 1).toLowerCase();
}

function recordMailAction(
  ctx: OperationContext,
  mailId: AnyMailId,
  result: string,
): void {
  insertAuditLog(ctx.db, {
    id: newId(AuditLogId),
    at: ctx.now,
    actor: "user",
    agent_id: null,
    action: "setting_changed",
    operation: null,
    result,
    target_id: mailId,
  });
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

/** Same-origin download path for a received or outgoing mail attachment in S11. */
export function attachmentDownloadPath(
  id: AttachmentId | OutgoingAttachmentId,
): string {
  return `/api/attachments/${id}`;
}

export type StoredAttachmentRef = {
  name: string;
  type: string;
  content_key: string;
};

export type AttachmentLookupOutcome =
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "ok"; attachment: StoredAttachmentRef };

export type AttachmentDownloadOutcome =
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "ok"; name: string; type: string; bytes: Uint8Array };

/** Authorize the login session and locate a received or outgoing attachment row inside DataStore. */
export async function findAttachmentForSessionInStore(
  deps: { db: Db; clock: Clock },
  input: { session_token: string; attachment_id: string },
): Promise<AttachmentLookupOutcome> {
  if (!(await checkSessionInStore(deps, input.session_token))) {
    return { kind: "unauthorized" };
  }
  const incomingId = AttachmentId.safeParse(input.attachment_id);
  if (incomingId.success) {
    if (deps.db.mail) {
      await deps.db.mail.attachment(deps.db, incomingId.data);
      if (
        !deps.db.mail.names.has(incomingId.data) ||
        !(await checkSessionInStore(deps, input.session_token))
      )
        return { kind: "not_found" };
    }
    const attachment = findAttachment(deps.db, incomingId.data);
    if (attachment === null || findMail(deps.db, attachment.mail_id) === null) {
      return { kind: "not_found" };
    }
    return {
      kind: "ok",
      attachment: {
        name: attachment.name,
        type: attachment.type,
        content_key: attachment.content_key,
      },
    };
  }
  const outgoingId = OutgoingAttachmentId.safeParse(input.attachment_id);
  if (outgoingId.success) {
    if (deps.db.mail) {
      const parent = deps.db.first(
        z.object({ outgoing_mail_id: OutgoingMailId }),
        "SELECT outgoing_mail_id FROM outgoing_attachments WHERE id=?",
        outgoingId.data,
      );
      if (!parent) return { kind: "not_found" };
      await deps.db.mail.outgoing.open(deps.db, parent.outgoing_mail_id);
      if (!(await checkSessionInStore(deps, input.session_token)))
        return { kind: "unauthorized" };
    }
    const attachment = findOutgoingAttachment(deps.db, outgoingId.data);
    if (
      attachment === null ||
      findOutgoingMail(deps.db, attachment.outgoing_mail_id) === null
    ) {
      return { kind: "not_found" };
    }
    return {
      kind: "ok",
      attachment: {
        name: attachment.name,
        type: attachment.type,
        content_key: attachment.content_key,
      },
    };
  }
  return { kind: "not_found" };
}

/** Download a stored mail attachment for a logged-in screen user. */
export async function downloadAttachment(
  env: Env,
  input: { session_token: string | null; attachment_id: string },
): Promise<AttachmentDownloadOutcome> {
  if (input.session_token === null) return { kind: "unauthorized" };
  const lookup = await getDataStore(env).findAttachmentForSession({
    session_token: input.session_token,
    attachment_id: input.attachment_id,
  });
  if (lookup.kind !== "ok") return lookup;
  const bytes = await getFile(filesFor(env), lookup.attachment.content_key);
  if (bytes === null) return { kind: "not_found" };
  return {
    kind: "ok",
    name: lookup.attachment.name,
    type: lookup.attachment.type,
    bytes,
  };
}

function screenFilter(
  input: ParsedScreenInput<"list_all_mails">,
  tab: Exclude<NonNullable<ParsedScreenInput<"list_all_mails">["tab"]>, "sent">,
  before: { at: number; id: string } | null,
  pending: MailId[],
) {
  return {
    tab,
    agent_id: input.agent_id ?? null,
    address_id: input.address_id ?? null,
    kind: input.kind ?? null,
    query: input.query || null,
    before,
    limit: input.limit + 1,
    ...(tab === "action" ? { pending_mail_ids: pending } : {}),
  };
}

export const listAllMails: OperationDefinition<
  ParsedScreenInput<"list_all_mails">,
  ScreenOutput<"list_all_mails">
> = {
  name: "list_all_mails",
  async prepare(_config, raw, db) {
    if (!db?.mail) return;
    const parsed = SCREEN_API.list_all_mails.input.safeParse(raw);
    if (!parsed.success) return;
    const input = parsed.data,
      tab = input.tab ?? "inbox";

    const cursor = MailCursor.optional().safeParse(input.cursor);
    if (!cursor.success) return;
    if (
      tab === "sent" ||
      (["all", "action", "trash"].includes(tab) && input.kind === undefined)
    ) {
      await prepareSentPage(db, {
        deleted: tab === "trash",
        agent_id: input.agent_id ?? null,
        address_id: input.address_id ?? null,
        query: input.query ?? null,
        before: cursor.data ?? null,
        limit: input.limit + 1,
        ...(tab === "action"
          ? {
              only_ids: listPendingMailApprovalTargets(db, systemClock.now())
                .outgoingIds,
            }
          : {}),
      });
    }
    if (tab === "sent") return;
    const pending =
      tab === "action"
        ? listPendingMailApprovalTargets(db, systemClock.now()).mailIds
        : [];
    const filter = screenFilter(input, tab, cursor.data ?? null, pending);
    await db.mail.page(db, filter, () => listScreenMails(db, filter));
  },
  actors: ["user"],
  input: SCREEN_API.list_all_mails.input,
  writes: false,
  tier: () => 3,
  inScope(ctx, input) {
    if (
      input.agent_id !== undefined &&
      findAgent(ctx.db, input.agent_id) === null
    ) {
      return false;
    }
    if (
      input.address_id !== undefined &&
      findAddress(ctx.db, input.address_id) === null
    ) {
      return false;
    }
    return true;
  },
  run(ctx, input) {
    let before: { at: number; id: string } | null = null;
    if (input.cursor !== undefined) {
      const parsedCursor = MailCursor.safeParse(input.cursor);
      if (!parsedCursor.success) {
        return {
          status: "invalid_input",
          message_id: "A08",
          message_params: { field: "cursor" },
        };
      }
      before = parsedCursor.data;
    }

    const tab = input.tab ?? "inbox";
    const queryText =
      input.query !== undefined && input.query !== "" ? input.query : null;
    const pendingTargets = listPendingMailApprovalTargets(ctx.db, ctx.now);
    const pendingMailSet = new Set<string>(pendingTargets.mailIds);
    const pendingOutgoingSet = new Set<string>(pendingTargets.outgoingIds);

    const toReceivedItem = (
      row: ScreenMailRow,
    ): { at: number; item: ScreenMailItem } => ({
      at: row.received_at,
      item: {
        mail_id: row.id,
        direction: "received",
        address_id: row.address_id,
        to: row.address,
        cc: [],
        from: row.from_address,
        subject: row.subject,
        received_at: toIso(row.received_at),
        delete_at: row.delete_at === null ? null : toIso(row.delete_at),
        kind: row.kind,
        status: row.status,
        outgoing_status: null,
        sender_agent: null,
        sender_verified: row.sender_verified,
        risk: row.risk,
        has_attachments: row.has_attachments,
        readable_agents: listReadableAgentsForMail(ctx.db, {
          id: row.id,
          address_id: row.address_id,
          status: row.status,
        }).map((a) => ({
          agent_id: a.agent_id,
          name: a.name,
          avatar: screenAgentAvatarOf(a.agent_id, a.avatar),
        })),
        is_read: row.owner_read_at !== null,
        hidden_from_agents: row.hidden_from_agents,
        has_pending_approval: pendingMailSet.has(row.id),
      },
    });

    const toSentItem = (
      row: ScreenOutgoingRow,
    ): { at: number; item: ScreenMailItem } => {
      const at = row.sent_at ?? row.created_at;
      const agent = {
        agent_id: row.agent_id,
        name: row.agent_name,
        avatar: screenAgentAvatarOf(row.agent_id, row.agent_avatar),
      };
      return {
        at,
        item: {
          mail_id: row.id,
          direction: "sent",
          address_id: row.from_address_id,
          to: row.to.join(", "),
          cc: row.cc,
          from: row.from_address,
          subject: row.subject,
          received_at: toIso(at),
          delete_at: row.delete_at === null ? null : toIso(row.delete_at),
          kind: "personal",
          status: "normal",
          outgoing_status: row.status,
          sender_agent: agent,
          sender_verified: true,
          risk: [],
          has_attachments: row.has_attachments,
          readable_agents: [agent],
          is_read: true,
          hidden_from_agents: false,
          has_pending_approval: pendingOutgoingSet.has(row.id),
        },
      };
    };

    const combined: { at: number; item: ScreenMailItem }[] = [];
    if (tab !== "sent") {
      const rows = listScreenMails(
        ctx.db,
        screenFilter(input, tab, before, pendingTargets.mailIds),
      );
      for (const row of rows) combined.push(toReceivedItem(row));
    }
    if (
      tab === "sent" ||
      ((tab === "all" || tab === "action" || tab === "trash") &&
        input.kind === undefined)
    ) {
      const rows = listScreenOutgoingMails(ctx.db, {
        deleted: tab === "trash",
        agent_id: input.agent_id ?? null,
        address_id: input.address_id ?? null,
        query: queryText,
        before,
        limit: input.limit + 1,
        ...(tab === "action" ? { only_ids: pendingTargets.outgoingIds } : {}),
      });
      for (const row of rows) combined.push(toSentItem(row));
    }
    combined.sort((a, b) => {
      if (b.at !== a.at) return b.at - a.at;
      if (b.item.mail_id > a.item.mail_id) return 1;
      if (b.item.mail_id < a.item.mail_id) return -1;
      return 0;
    });

    const page = combined.slice(0, input.limit);
    const last = page.at(-1);
    const hasMore = combined.length > input.limit && last !== undefined;

    return {
      status: "ok",
      data: {
        mails: page.map((entry) => entry.item),
        next_cursor: hasMore ? encodeCursor(last.at, last.item.mail_id) : null,
      },
      message_id: "A23",
    };
  },
};

type PreparedMailBody = {
  mail_id: MailId;
  /**
   * The subject as it arrived. The stored one has its code hidden for
   * agents; the user may see the code, so the screen shows this one.
   */
  subject: string;
  text: string | null;
  sanitized_html: string | null;
  html_frame_path: string | null;
  has_blocked_images: boolean;
} | null;

export const readAnyMail: OperationDefinition<
  ParsedScreenInput<"read_any_mail">,
  ScreenOutput<"read_any_mail">,
  PreparedMailBody
> = {
  name: "read_any_mail",
  actors: ["user"],
  input: SCREEN_API.read_any_mail.input,
  writes: false,
  tier: () => 3,
  inScope(ctx, input) {
    const incoming = MailId.safeParse(input.mail_id);
    if (incoming.success) return findMail(ctx.db, incoming.data) !== null;
    const outgoing = OutgoingMailId.safeParse(input.mail_id);
    return outgoing.success && findOutgoingMail(ctx.db, outgoing.data) !== null;
  },
  async prepare(
    config: OperationConfig,
    rawInput?: unknown,
    db?: Db,
  ): Promise<PreparedMailBody> {
    if (db === undefined || config.files === undefined) return null;
    const parsed = SCREEN_API.read_any_mail.input.safeParse(rawInput);
    if (!parsed.success) return null;
    const incoming = MailId.safeParse(parsed.data.mail_id);
    if (!incoming.success) {
      await db.mail?.outgoing.open(db, parsed.data.mail_id);
      return null;
    }
    await db.mail?.one(db, incoming.data, true);
    const mail = findMail(db, incoming.data);
    if (mail === null) return null;
    const raw = await getFile(config.files, mail.raw_key);
    if (raw === null) return null;
    const content = await parseMailContent(raw);
    const allowExternalImages = parsed.data.allow_external_images === true;
    const sanitized =
      content.html === undefined || content.html === null
        ? null
        : sanitizeMailHtml(content.html, {
            allowExternalImages,
          });
    const htmlFramePath =
      sanitized === null
        ? null
        : await mailHtmlFramePath(
            config.frame_key ?? config.encryption_key,
            mail.id,
            allowExternalImages,
          );
    return {
      mail_id: mail.id,
      subject: content.subject,
      text: content.text === "" ? null : content.text,
      sanitized_html: sanitized?.html ?? null,
      html_frame_path: htmlFramePath,
      has_blocked_images: sanitized?.has_blocked_images ?? false,
    };
  },
  run(ctx, input, prepared) {
    const outgoingId = OutgoingMailId.safeParse(input.mail_id);
    if (outgoingId.success) {
      const outgoing = findOutgoingMail(ctx.db, outgoingId.data);
      // A deleted mail still opens from the trash tab, so it can be restored.
      if (outgoing === null) {
        return { status: "not_found", message_id: "A07" };
      }
      const senderAddr = findAddress(ctx.db, outgoing.from_address_id);
      const agent = findAgent(ctx.db, outgoing.agent_id);
      const senderAgent =
        agent === null
          ? null
          : {
              agent_id: agent.id,
              name: agent.name,
              avatar: screenAgentAvatarOf(agent.id, agent.avatar),
            };
      const pendingRow = findPendingApprovalForOutgoingMail(
        ctx.db,
        outgoing.id,
        ctx.now,
      );
      const at = outgoing.sent_at ?? outgoing.created_at;
      const fromAddress = senderAddr?.address ?? "";
      return {
        status: "ok",
        data: {
          mail_id: outgoing.id,
          direction: "sent",
          address_id: outgoing.from_address_id,
          to: outgoing.to.join(", "),
          cc: outgoing.cc,
          from: fromAddress,
          sender_domain: senderDomainOf(fromAddress),
          subject: outgoing.subject,
          received_at: toIso(at),
          delete_at:
            outgoing.delete_at === null ? null : toIso(outgoing.delete_at),
          kind: "personal",
          status: "normal",
          outgoing_status: outgoing.status,
          sender_agent: senderAgent,
          sender_verified: true,
          risk: [],
          readable_agents: senderAgent === null ? [] : [senderAgent],
          text: outgoing.body,
          sanitized_html: null,
          html_frame_path: null,
          has_blocked_images: false,
          attachments: listOutgoingAttachments(ctx.db, outgoing.id).map(
            (att) => ({
              attachment_id: att.id,
              name: att.name,
              type: att.type,
              size: att.size,
              download_path: attachmentDownloadPath(att.id),
            }),
          ),
          candidate_services: [],
          is_read: true,
          hidden_from_agents: false,
          pending_approval:
            pendingRow === null ? null : approvalItemOf(ctx.db, pendingRow),
        },
        message_id: "A23",
      };
    }

    const incomingId = MailId.safeParse(input.mail_id);
    const mail = incomingId.success ? findMail(ctx.db, incomingId.data) : null;
    if (mail === null) return { status: "not_found", message_id: "A07" };
    markMailRead(ctx.db, mail.id, ctx.now);
    const address = findAddress(ctx.db, mail.address_id);
    const senderDomain = senderDomainOf(mail.from_address);

    const entries = listLedgerEntriesByAddress(ctx.db, mail.address_id);
    const uniqueServices = new Map<ServiceId, string>();
    let domainAlreadyKnown = senderDomain === "";
    for (const entry of entries) {
      if (entry.service_id === null) continue;
      const service = findService(ctx.db, entry.service_id);
      if (service === null) continue;
      uniqueServices.set(service.id, service.name);
      const domains = listServiceDomains(ctx.db, service.id);
      if (
        domains.some(
          (d) => senderDomain === d || senderDomain.endsWith(`.${d}`),
        )
      ) {
        domainAlreadyKnown = true;
      }
    }
    const candidateServices = domainAlreadyKnown
      ? []
      : [...uniqueServices.entries()].map(([service_id, name]) => ({
          service_id,
          name,
        }));

    const body =
      prepared !== null && prepared.mail_id === mail.id
        ? prepared
        : {
            subject: mail.subject,
            text: mail.agent_text,
            sanitized_html: null,
            html_frame_path: null,
            has_blocked_images: false,
          };

    const pendingRow = findPendingApprovalForMail(ctx.db, mail.id, ctx.now);
    // Reuse only this detail's opened sender. Other operations must still
    // resolve eligible codes independently of any headers they have read.
    if (
      pendingRow &&
      mail.status === "normal" &&
      (mail.delete_at === null || mail.delete_at > ctx.now)
    )
      ctx.db.mail?.senders.set(mail.id, mail.from_address);

    return {
      status: "ok",
      data: {
        mail_id: mail.id,
        direction: "received",
        address_id: mail.address_id,
        to: address?.address ?? "",
        cc: [],
        from: mail.from_address,
        sender_domain: senderDomain,
        subject: body.subject,
        received_at: toIso(mail.received_at),
        delete_at: mail.delete_at === null ? null : toIso(mail.delete_at),
        kind: mail.kind,
        status: mail.status,
        outgoing_status: null,
        sender_agent: null,
        sender_verified: mail.sender_verified,
        risk: mail.risk,
        readable_agents: listReadableAgentsForMail(ctx.db, mail).map((a) => ({
          agent_id: a.agent_id,
          name: a.name,
          avatar: screenAgentAvatarOf(a.agent_id, a.avatar),
        })),
        text: body.text,
        sanitized_html: body.sanitized_html,
        html_frame_path: body.html_frame_path,
        has_blocked_images: body.has_blocked_images,
        attachments: listAttachmentsByMail(ctx.db, mail.id).map((att) => ({
          attachment_id: att.id,
          name: att.name,
          type: att.type,
          size: att.size,
          download_path: attachmentDownloadPath(att.id),
        })),
        candidate_services: candidateServices,
        is_read: true,
        hidden_from_agents: mail.hidden_from_agents,
        pending_approval:
          pendingRow === null ? null : approvalItemOf(ctx.db, pendingRow),
      },
      message_id: "A23",
    };
  },
};

export const addServiceDomain: OperationDefinition<
  ParsedScreenInput<"add_service_domain">,
  never
> = {
  name: "add_service_domain",
  actors: ["user"],
  input: SCREEN_API.add_service_domain.input,
  async prepare(_config, raw, db) {
    const parsed = SCREEN_API.add_service_domain.input.safeParse(raw);
    if (parsed.success && db?.mail) {
      await db.mail.one(db, parsed.data.mail_id);
      await db.mail.codes(db, systemClock.now());
    }
    return undefined;
  },
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const mail = findMail(ctx.db, input.mail_id);
    if (mail === null || senderDomainOf(mail.from_address) === "") return false;
    if (findService(ctx.db, input.service_id) === null) return false;
    return listLedgerEntriesByAddress(ctx.db, mail.address_id).some(
      (entry) => entry.service_id === input.service_id,
    );
  },
  run(ctx, input) {
    const mail = findMail(ctx.db, input.mail_id);
    if (mail === null) return { status: "not_found", message_id: "A07" };
    const domain = senderDomainOf(mail.from_address);
    if (
      domain === "" ||
      overlapsOtherService(ctx.db, domain, input.service_id)
    ) {
      return {
        status: "invalid_input",
        message_id: "A08",
        message_params: { field: "service_id" },
      };
    }
    insertServiceDomain(ctx.db, {
      service_id: input.service_id,
      domain,
      added_at: ctx.now,
    });
    assignServiceToPendingCodes(
      ctx.db,
      mail.address_id,
      domain,
      input.service_id,
    );
    recordMailAction(ctx, mail.id, "service_domain_added");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

type PreparedRelease = {
  mail_id: MailId;
  codes: { kind: "code" | "link"; value: ArrayBuffer }[];
} | null;

export const releaseQuarantined: OperationDefinition<
  ParsedScreenInput<"release_quarantined">,
  never,
  PreparedRelease
> = {
  name: "release_quarantined",
  actors: ["user"],
  input: SCREEN_API.release_quarantined.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    findMail(ctx.db, input.mail_id)?.status === "quarantined",
  async prepare(
    config: OperationConfig,
    rawInput?: unknown,
    db?: Db,
  ): Promise<PreparedRelease> {
    if (db === undefined || config.files === undefined) return null;
    const parsed = SCREEN_API.release_quarantined.input.safeParse(rawInput);
    if (!parsed.success) return null;
    const mail = findMail(db, parsed.data.mail_id);
    if (mail === null || mail.status !== "quarantined") return null;
    // No code can be restored after the hosted receipt deadline. The
    // transaction below still releases the mail and rechecks that deadline.
    if (db.mail && mail.received_at + CODE_TTL_MS <= systemClock.now())
      return { mail_id: mail.id, codes: [] };
    await db.mail?.one(db, mail.id);
    const raw = await getFile(config.files, mail.raw_key);
    if (raw === null) return { mail_id: mail.id, codes: [] };

    const content = await parseMailContent(raw);
    const code = findMailCode(content.subject, content.text);
    const loginLinks = findLoginLinks(
      content.text,
      content.links,
      mail.sender_verified,
    );
    const items = [
      ...(code === null ? [] : [{ kind: "code" as const, value: code.value }]),
      ...loginLinks.map((href) => ({ kind: "link" as const, value: href })),
    ];
    if (items.length === 0) return { mail_id: mail.id, codes: [] };

    const key = await importSecretKey(config.encryption_key);
    const codes = await Promise.all(
      items.map(async (item) => ({
        kind: item.kind,
        value: toArrayBuffer(
          await encryptSecret(
            key,
            item.value,
            db.mail
              ? codeContext(mail.id, mail.address_id, item.kind)
              : "codes.value",
          ),
        ),
      })),
    );
    return { mail_id: mail.id, codes };
  },
  run(ctx, input, prepared) {
    const mail = findMail(ctx.db, input.mail_id);
    if (mail === null || mail.status !== "quarantined") {
      return { status: "not_found", message_id: "A07" };
    }
    const retentionDays = getUser(ctx.db)?.retention_days ?? null;
    const deleteAt =
      retentionDays === null ? null : mail.received_at + retentionDays * DAY_MS;

    if (
      !updateMailStatus(
        ctx.db,
        mail.id,
        "quarantined",
        "normal",
        null,
        deleteAt,
      )
    ) {
      return { status: "not_found", message_id: "A07" };
    }

    // Releasing an old hosted message must not renew a code's lifetime.
    const received = ctx.db.mail ? mail.received_at : ctx.now;
    if (
      received + CODE_TTL_MS > ctx.now &&
      prepared !== null &&
      prepared.mail_id === mail.id &&
      prepared.codes.length > 0
    ) {
      const domain = senderDomainOf(mail.from_address);
      const serviceId =
        domain === "" ? null : findServiceIdByDomain(ctx.db, domain);
      for (const code of prepared.codes) {
        insertCode(ctx.db, {
          id: newId(CodeId),
          mail_id: mail.id,
          address_id: mail.address_id,
          service_id: serviceId,
          kind: code.kind,
          value: code.value,
          status: "pending",
          received_at: received,
          expires_at: received + CODE_TTL_MS,
        });
      }
      ctx.wake(`address:${mail.address_id}`);
    }

    recordMailAction(ctx, mail.id, "quarantine_released");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const discardQuarantined: OperationDefinition<
  ParsedScreenInput<"discard_quarantined">,
  never
> = {
  name: "discard_quarantined",
  actors: ["user"],
  input: SCREEN_API.discard_quarantined.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    findMail(ctx.db, input.mail_id)?.status === "quarantined",
  run(ctx, input) {
    if (
      !updateMailStatus(ctx.db, input.mail_id, "quarantined", "discarded", null)
    ) {
      return { status: "not_found", message_id: "A07" };
    }
    recordMailAction(ctx, input.mail_id, "quarantine_discarded");
    return { status: "ok", message_id: "I12" };
  },
  storedResult: (result) => result,
};

export const restoreQuarantined: OperationDefinition<
  ParsedScreenInput<"restore_quarantined">,
  never
> = {
  name: "restore_quarantined",
  actors: ["user"],
  input: SCREEN_API.restore_quarantined.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    findMail(ctx.db, input.mail_id)?.status === "discarded",
  run(ctx, input) {
    if (
      !updateMailStatus(
        ctx.db,
        input.mail_id,
        "discarded",
        "quarantined",
        "paused_address",
      )
    ) {
      return { status: "not_found", message_id: "A07" };
    }
    recordMailAction(ctx, input.mail_id, "quarantine_restored");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const deleteMailOp: OperationDefinition<
  ParsedScreenInput<"delete_mail">,
  never
> = {
  name: "delete_mail",
  async prepare(_config, raw, db) {
    const parsed = SCREEN_API.delete_mail.input.safeParse(raw);
    if (parsed.success && db?.mail)
      await db.mail.outgoing.open(db, parsed.data.mail_id);
  },
  actors: ["user"],
  input: SCREEN_API.delete_mail.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const incoming = MailId.safeParse(input.mail_id);
    if (incoming.success) {
      const mail = findMail(ctx.db, incoming.data);
      return mail !== null && mail.status !== "discarded";
    }
    const outgoing = OutgoingMailId.safeParse(input.mail_id);
    if (outgoing.success) {
      const row = findOutgoingMail(ctx.db, outgoing.data);
      return (
        row !== null && row.status !== "waiting" && row.deleted_at === null
      );
    }
    return false;
  },
  run(ctx, input) {
    const incoming = MailId.safeParse(input.mail_id);
    if (incoming.success) {
      if (!softDeleteMail(ctx.db, incoming.data)) {
        return { status: "not_found", message_id: "A07" };
      }
      recordMailAction(ctx, incoming.data, "mail_deleted");
      return { status: "ok", message_id: "I12" };
    }
    const outgoing = OutgoingMailId.safeParse(input.mail_id);
    if (outgoing.success) {
      if (!softDeleteOutgoingMail(ctx.db, outgoing.data, ctx.now)) {
        return { status: "not_found", message_id: "A07" };
      }
      recordMailAction(ctx, outgoing.data, "mail_deleted");
      return { status: "ok", message_id: "I12" };
    }
    return { status: "not_found", message_id: "A07" };
  },
  storedResult: (result) => result,
};

export const restoreMailOp: OperationDefinition<
  ParsedScreenInput<"restore_mail">,
  never
> = {
  name: "restore_mail",
  async prepare(_config, raw, db) {
    const parsed = SCREEN_API.restore_mail.input.safeParse(raw);
    if (parsed.success && db?.mail)
      await db.mail.outgoing.open(db, parsed.data.mail_id);
  },
  actors: ["user"],
  input: SCREEN_API.restore_mail.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const incoming = MailId.safeParse(input.mail_id);
    if (incoming.success) {
      return findMail(ctx.db, incoming.data)?.status === "discarded";
    }
    const outgoing = OutgoingMailId.safeParse(input.mail_id);
    if (outgoing.success) {
      const row = findOutgoingMail(ctx.db, outgoing.data);
      return row !== null && row.deleted_at !== null;
    }
    return false;
  },
  run(ctx, input) {
    const incoming = MailId.safeParse(input.mail_id);
    if (incoming.success) {
      if (!restoreDeletedMail(ctx.db, incoming.data)) {
        return { status: "not_found", message_id: "A07" };
      }
      recordMailAction(ctx, incoming.data, "mail_restored");
      return { status: "ok", message_id: "I21" };
    }
    const outgoing = OutgoingMailId.safeParse(input.mail_id);
    if (outgoing.success) {
      if (!restoreDeletedOutgoingMail(ctx.db, outgoing.data)) {
        return { status: "not_found", message_id: "A07" };
      }
      recordMailAction(ctx, outgoing.data, "mail_restored");
      return { status: "ok", message_id: "I21" };
    }
    return { status: "not_found", message_id: "A07" };
  },
  storedResult: (result) => result,
};

export const setMailHiddenOp: OperationDefinition<
  ParsedScreenInput<"set_mail_hidden">,
  never
> = {
  name: "set_mail_hidden",
  actors: ["user"],
  input: SCREEN_API.set_mail_hidden.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const mail = findMail(ctx.db, input.mail_id);
    return mail !== null && mail.status !== "discarded";
  },
  run(ctx, input) {
    if (!setMailHiddenFromAgents(ctx.db, input.mail_id, input.hidden)) {
      return { status: "not_found", message_id: "A07" };
    }
    recordMailAction(
      ctx,
      input.mail_id,
      input.hidden ? "mail_hidden_from_agents" : "mail_shown_to_agents",
    );
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};
