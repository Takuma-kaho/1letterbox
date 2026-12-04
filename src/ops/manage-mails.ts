// Human-only mail & quarantine operations for S11 Mail screen and S05
// Quarantine tab: list_all_mails, read_any_mail, add_service_domain,
// release_quarantined, discard_quarantined, and restore_quarantined.
// See docs/04_design/01_external/04_crud.md「2-1」「2-2」 and
// docs/04_design/02_internal/04_screen_detail.md「3-3. S11 メール」「3-5. S05 隔離」
import { z } from "zod";
import type { Clock } from "../shared/clock";
import { CODE_TTL_MS } from "../shared/config";
import { encryptSecret, importSecretKey } from "../shared/crypto";
import {
  AttachmentId,
  AuditLogId,
  CodeId,
  MailId,
  newId,
  type ServiceId,
} from "../shared/ids";
import { sanitizeMailHtml } from "../shared/sanitize-html";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../shared/screen-api";
import { toIso } from "../shared/time";
import { findAddress } from "../store/addresses";
import { findAgent } from "../store/agents";
import { insertAuditLog } from "../store/audit-logs";
import { assignServiceToPendingCodes, insertCode } from "../store/codes";
import { getDataStore } from "../store/data-store";
import type { Db } from "../store/db";
import { getFile } from "../store/files";
import { listLedgerEntriesByAddress } from "../store/ledger-entries";
import {
  findAttachment,
  findMail,
  listAttachmentsByMail,
  listReadableAgentsForMail,
  listScreenMails,
  updateMailStatus,
  type AttachmentRow,
} from "../store/mails";
import {
  findService,
  findServiceIdByDomain,
  insertServiceDomain,
  listServiceDomains,
  overlapsOtherService,
} from "../store/services";
import { getUser } from "../store/users";
import { findCode, findLoginLinks } from "./extract-codes";
import { Cursor, encodeCursor } from "./inputs";
import { checkSessionInStore } from "./login";
import { parseMailContent } from "./mail-content";
import type {
  OperationConfig,
  OperationContext,
  OperationDefinition,
} from "./operation";

const DAY_MS = 24 * 60 * 60 * 1000;
const MailCursor = Cursor.pipe(z.object({ at: z.number().int(), id: MailId }));

function senderDomainOf(fromAddress: string): string {
  const at = fromAddress.lastIndexOf("@");
  return at === -1 ? "" : fromAddress.slice(at + 1).toLowerCase();
}

function recordMailAction(
  ctx: OperationContext,
  mailId: MailId,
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

/** Same-origin download path for a mail attachment shown in S11. */
export function attachmentDownloadPath(id: AttachmentId): string {
  return `/api/attachments/${id}`;
}

export type AttachmentLookupOutcome =
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "ok"; attachment: AttachmentRow };

export type AttachmentDownloadOutcome =
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "ok"; name: string; type: string; bytes: Uint8Array };

/** Authorize the login session and locate an attachment row inside DataStore. */
export async function findAttachmentForSessionInStore(
  deps: { db: Db; clock: Clock },
  input: { session_token: string; attachment_id: string },
): Promise<AttachmentLookupOutcome> {
  if (!(await checkSessionInStore(deps, input.session_token))) {
    return { kind: "unauthorized" };
  }
  const parsed = AttachmentId.safeParse(input.attachment_id);
  if (!parsed.success) return { kind: "not_found" };
  const attachment = findAttachment(deps.db, parsed.data);
  if (attachment === null || findMail(deps.db, attachment.mail_id) === null) {
    return { kind: "not_found" };
  }
  return { kind: "ok", attachment };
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
  const bytes = await getFile(env.FILES, lookup.attachment.content_key);
  if (bytes === null) return { kind: "not_found" };
  return {
    kind: "ok",
    name: lookup.attachment.name,
    type: lookup.attachment.type,
    bytes,
  };
}

export const listAllMails: OperationDefinition<
  ParsedScreenInput<"list_all_mails">,
  ScreenOutput<"list_all_mails">
> = {
  name: "list_all_mails",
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
    let before: { at: number; id: MailId } | null = null;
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

    const queryText =
      input.query !== undefined && input.query !== "" ? input.query : null;
    const rows = listScreenMails(ctx.db, {
      tab: input.tab ?? "inbox",
      agent_id: input.agent_id ?? null,
      address_id: input.address_id ?? null,
      kind: input.kind ?? null,
      query: queryText,
      before,
      limit: input.limit + 1,
    });
    const page = rows.slice(0, input.limit);
    const last = page.at(-1);
    const hasMore = rows.length > input.limit && last !== undefined;

    return {
      status: "ok",
      data: {
        mails: page.map((row) => ({
          mail_id: row.id,
          address_id: row.address_id,
          to: row.address,
          from: row.from_address,
          subject: row.subject,
          received_at: toIso(row.received_at),
          delete_at: row.delete_at === null ? null : toIso(row.delete_at),
          kind: row.kind,
          status: row.status,
          sender_verified: row.sender_verified,
          risk: row.risk,
          has_attachments: row.has_attachments,
          readable_agents: listReadableAgentsForMail(ctx.db, {
            id: row.id,
            address_id: row.address_id,
            status: row.status,
          }),
        })),
        next_cursor: hasMore ? encodeCursor(last.received_at, last.id) : null,
      },
      message_id: "A23",
    };
  },
};

type PreparedMailBody = {
  mail_id: MailId;
  text: string | null;
  sanitized_html: string | null;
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
  inScope: (ctx, input) => findMail(ctx.db, input.mail_id) !== null,
  async prepare(
    config: OperationConfig,
    rawInput?: unknown,
    db?: Db,
  ): Promise<PreparedMailBody> {
    if (db === undefined || config.files === undefined) return null;
    const parsed = SCREEN_API.read_any_mail.input.safeParse(rawInput);
    if (!parsed.success) return null;
    const mail = findMail(db, parsed.data.mail_id);
    if (mail === null) return null;
    const raw = await getFile(config.files, mail.raw_key);
    if (raw === null) return null;
    const content = await parseMailContent(raw);
    const sanitized =
      content.html === undefined || content.html === null
        ? null
        : sanitizeMailHtml(content.html, {
            allowExternalImages: parsed.data.allow_external_images === true,
          });
    return {
      mail_id: mail.id,
      text: content.text === "" ? null : content.text,
      sanitized_html: sanitized?.html ?? null,
      has_blocked_images: sanitized?.has_blocked_images ?? false,
    };
  },
  run(ctx, input, prepared) {
    const mail = findMail(ctx.db, input.mail_id);
    if (mail === null) return { status: "not_found", message_id: "A07" };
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
            text: mail.agent_text,
            sanitized_html: null,
            has_blocked_images: false,
          };

    return {
      status: "ok",
      data: {
        mail_id: mail.id,
        address_id: mail.address_id,
        to: address?.address ?? "",
        from: mail.from_address,
        sender_domain: senderDomain,
        subject: mail.subject,
        received_at: toIso(mail.received_at),
        delete_at: mail.delete_at === null ? null : toIso(mail.delete_at),
        kind: mail.kind,
        status: mail.status,
        sender_verified: mail.sender_verified,
        risk: mail.risk,
        readable_agents: listReadableAgentsForMail(ctx.db, mail),
        text: body.text,
        sanitized_html: body.sanitized_html,
        has_blocked_images: body.has_blocked_images,
        attachments: listAttachmentsByMail(ctx.db, mail.id).map((att) => ({
          attachment_id: att.id,
          name: att.name,
          type: att.type,
          size: att.size,
          download_path: attachmentDownloadPath(att.id),
        })),
        candidate_services: candidateServices,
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
    const raw = await getFile(config.files, mail.raw_key);
    if (raw === null) return { mail_id: mail.id, codes: [] };

    const content = await parseMailContent(raw);
    const code = findCode(`${content.subject}\n${content.text}`);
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
          await encryptSecret(key, item.value, "codes.value"),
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

    if (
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
          received_at: ctx.now,
          expires_at: ctx.now + CODE_TTL_MS,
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
