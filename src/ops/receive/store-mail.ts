// The store stage: read the mail, take out codes and login links, hide them
// in the text agents read, label risks, decide the kind and whether to
// quarantine (only mail to a paused address), and write the mail. Work that must wait (parsing, encryption, R2) is done
// first; the rows are then written in one transaction in the data store.
// A stage can run twice (a lost ack), so a mail already written is skipped.
// See docs/04_design/02_internal/03_processing_logic.md「3-4. 取り出しと保存（store）」
import { edition } from "../../shared/tenant";
import { filesFor } from "../../store/personal-files";
import type { Clock } from "../../shared/clock";
import type {
  MailKind,
  QuarantineReason,
  RiskReason,
} from "../../shared/codes";
import { CODE_TTL_MS } from "../../shared/config";
import { encryptSecret, importSecretKey } from "../../shared/crypto";
import {
  AttachmentId,
  CodeId,
  newId,
  type AttachmentId as AttachmentIdType,
} from "../../shared/ids";
import type { MailJob } from "../../shared/mail-job";
import { findAddress } from "../../store/addresses";
import { insertCode } from "../../store/codes";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";
import { getFile, putFile } from "../../store/files";
import { insertAttachment, insertMail, mailExists } from "../../store/mails";
import { findSenderKind } from "../../store/sender-kinds";
import { findServiceIdByDomain } from "../../store/services";
import { getUser } from "../../store/users";
import { findLoginLinks, findMailCode, hideValues } from "./extract-codes";
import { parseMailContent } from "./mail-content";
import { findReplyTarget } from "./reply-match";
import { riskOf } from "./risk";
import type { AttachmentBlock } from "../../shared/codes";
import { blockOf } from "../../shared/file-safety";

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the store stage hands to the data store. Code values are encrypted. */
export type MailRecord = {
  job: MailJob & { sender_verified: boolean };
  from: string;
  subject: string;
  agent_text: string;
  message_id: string | null;
  in_reply_to: string | null;
  references: string[];
  hints: { has_code_or_link: boolean; is_bulk: boolean; is_automatic: boolean };
  risk: RiskReason[];
  attachments: {
    id: AttachmentIdType;
    name: string;
    type: string;
    size: number;
    content_key: string;
    blocked: AttachmentBlock | null;
  }[];
  codes: { kind: "code" | "link"; value: ArrayBuffer }[];
};

/** Run the store stage. Returns the job for the notify stage. */
export async function storeMail(
  env: Env,
  job: MailJob,
  lease?: string,
): Promise<MailJob> {
  const { sender_verified: senderVerified } = job;
  // The verify stage always sets it, so a job without it is a bug.
  if (senderVerified === undefined)
    throw new Error("The job has no verify result.");
  const next: MailJob = { ...job, stage: "notify" };
  const store = getDataStore(env);
  if (await store.isMailStored(job.mail_id)) return next;

  const raw = await getFile(filesFor(env), job.raw_key);
  if (raw === null) throw new Error("The raw mail is missing.");
  const content = await parseMailContent(raw);
  const risk = riskOf(content, await store.servicesWithDomains());

  const code = findMailCode(content.subject, content.text);
  const loginLinks = findLoginLinks(
    content.text,
    content.links,
    senderVerified,
  );
  const hidden = [
    ...(code === null ? [] : [code.written, code.value]),
    ...loginLinks,
  ];

  const key =
    edition(env) === "hosted"
      ? null
      : await importSecretKey(env.ENCRYPTION_KEY);
  const codes = await Promise.all(
    [
      ...(code === null ? [] : [{ kind: "code" as const, value: code.value }]),
      ...loginLinks.map((href) => ({ kind: "link" as const, value: href })),
    ].map(async (c) => ({
      kind: c.kind,
      value: toArrayBuffer(
        key === null
          ? await store.sealIncoming(c.value, {
              mail: job.mail_id,
              address: job.address_id,
              kind: c.kind,
            })
          : await encryptSecret(key, c.value, "codes.value"),
      ),
    })),
  );

  // Files go to R2 before the rows, because R2 cannot be called in a transaction.
  const folder = job.raw_key.slice(0, job.raw_key.lastIndexOf("/") + 1);
  // Finish every upload before releasing a failed stage for retry or cleanup.
  const uploads = await Promise.allSettled(
    content.attachments.map(async (file) => {
      const id = newId(AttachmentId);
      const contentKey = `${folder}${id}`;
      await putFile(filesFor(env), contentKey, toArrayBuffer(file.bytes));
      return {
        id,
        name: file.name,
        type: file.type,
        size: file.bytes.length,
        content_key: contentKey,
        blocked: blockOf(file.name, file.type, file.bytes),
      };
    }),
  );

  const attachments = uploads.map((upload) => {
    if (upload.status === "rejected") throw upload.reason;
    return upload.value;
  });

  await store.storeReceivedMail(
    {
      job: { ...job, sender_verified: senderVerified },
      from: content.from,
      subject: hideValues(content.subject, hidden),
      agent_text: hideValues(content.text, hidden),
      message_id: content.message_id,
      in_reply_to: content.in_reply_to,
      references: content.references,
      hints: {
        has_code_or_link: codes.length > 0,
        is_bulk: content.is_bulk,
        is_automatic: content.is_automatic,
      },
      risk,
      attachments,
      codes,
    },
    lease,
  );
  return next;
}

/** Write a received mail. Runs inside the data store, in one transaction. */
export function storeReceivedMailInStore(
  deps: { db: Db; clock: Clock },
  record: MailRecord,
  savePrivate?: { save: (db: Db) => void; senderTag: string },
): void {
  const { db } = deps;
  const { job } = record;
  db.transaction(() => {
    if (mailExists(db, job.mail_id)) return;
    const address = findAddress(db, job.address_id);
    const quarantine = quarantineReason(address?.status === "paused");
    const retentionDays = getUser(db)?.retention_days ?? null;
    const replyToOutgoingId = findReplyTarget(db, {
      from: record.from,
      subject: record.subject,
      sender_verified: job.sender_verified,
      in_reply_to: record.in_reply_to,
      references: record.references,
      received_at: job.received_at,
    });
    insertMail(db, {
      id: job.mail_id,
      address_id: job.address_id,
      from_address: savePrivate ? "" : record.from,
      sender_verified: job.sender_verified,
      subject: savePrivate ? "" : record.subject,
      agent_text: savePrivate ? "" : record.agent_text,
      raw_key: job.raw_key,
      message_id: savePrivate ? null : record.message_id,
      in_reply_to: savePrivate ? null : record.in_reply_to,
      references:
        savePrivate || record.references.length === 0
          ? null
          : JSON.stringify(record.references),
      reply_to_outgoing_id: replyToOutgoingId,
      kind: decideKind(
        record.from === ""
          ? null
          : findSenderKind(db, savePrivate?.senderTag ?? record.from),
        record.hints,
      ),
      risk: record.risk,
      status: quarantine === null ? "normal" : "quarantined",
      quarantine_reason: quarantine,
      hidden_from_agents: false,
      received_at: job.received_at,
      delete_at:
        retentionDays === null
          ? null
          : job.received_at + retentionDays * DAY_MS,
    });
    for (const file of record.attachments)
      insertAttachment(db, {
        ...file,
        ...(savePrivate ? { name: "", type: "" } : {}),
        mail_id: job.mail_id,
        checked: true,
      });
    savePrivate?.save(db);
    // Codes are only kept from mail that is not quarantined.
    if (quarantine !== null) return;
    const domain = record.from.slice(record.from.lastIndexOf("@") + 1);
    const serviceId = domain === "" ? null : findServiceIdByDomain(db, domain);
    for (const code of record.codes)
      insertCode(db, {
        id: newId(CodeId),
        mail_id: job.mail_id,
        address_id: job.address_id,
        service_id: serviceId,
        kind: code.kind,
        value: code.value,
        status: "pending",
        received_at: job.received_at,
        expires_at: job.received_at + CODE_TTL_MS,
      });
  });
}

/** Why to quarantine, or null. Only mail to a paused address is quarantined; risk only labels. */
export function quarantineReason(isPaused: boolean): QuarantineReason | null {
  return isPaused ? "paused_address" : null;
}

/**
 * The kind of a mail: the one the user set for the sender, else auth when
 * a code or link was found, else promo for bulk mail, else notice for mail a
 * system sent, else other (proposal).
 */
export function decideKind(
  setForSender: MailKind | null,
  hints: MailRecord["hints"],
): MailKind {
  if (setForSender !== null) return setForSender;
  if (hints.has_code_or_link) return "auth";
  if (hints.is_bulk) return "promo";
  if (hints.is_automatic) return "notice";
  return "other";
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}
