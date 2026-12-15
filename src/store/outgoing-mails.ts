// The outgoing_mails and outgoing_attachments tables: mails agents send or ask
// to send, plus their attachments in R2.
// See docs/04_design/02_internal/01_data_structure.md「3-23. `outgoing_mails`」「3-24. `outgoing_attachments`」
import { z } from "zod";
import { OUTGOING_STATUSES, type OutgoingStatus } from "../shared/codes";
import {
  AddressId,
  AgentId,
  MailId,
  OutgoingAttachmentId,
  OutgoingMailId,
} from "../shared/ids";
import { outgoingAttachmentKey } from "./files";
import type { Db } from "./db";

const StringList = z
  .string()
  .transform((text): unknown => JSON.parse(text))
  .pipe(z.array(z.string()));

export const OutgoingMailRow = z.object({
  id: OutgoingMailId,
  agent_id: AgentId,
  from_address_id: AddressId,
  to: StringList,
  cc: StringList,
  recipient_count: z.number().int(),
  subject: z.string(),
  body: z.string(),
  message_id: z.string(),
  reply_to_mail_id: MailId.nullable(),
  status: z.enum(OUTGOING_STATUSES),
  created_at: z.number().int(),
  sent_at: z.number().int().nullable(),
  delete_at: z.number().int().nullable(),
  deleted_at: z.number().int().nullable(),
});
export type OutgoingMailRow = z.output<typeof OutgoingMailRow>;

export type NewOutgoingMailRow = Omit<OutgoingMailRow, "deleted_at"> & {
  deleted_at?: number | null;
};

export const OutgoingAttachmentRow = z.object({
  id: OutgoingAttachmentId,
  outgoing_mail_id: OutgoingMailId,
  name: z.string(),
  type: z.string(),
  size: z.number().int(),
  content_key: z.string(),
});
export type OutgoingAttachmentRow = z.infer<typeof OutgoingAttachmentRow>;

export function insertOutgoingMail(db: Db, row: NewOutgoingMailRow): void {
  db.run(
    `INSERT INTO outgoing_mails (id, agent_id, from_address_id, "to", cc, recipient_count,
      subject, body, message_id, reply_to_mail_id, status, created_at, sent_at, delete_at, deleted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.agent_id,
    row.from_address_id,
    JSON.stringify(db.mail ? [] : row.to),
    JSON.stringify(db.mail ? [] : row.cc),
    row.recipient_count,
    db.mail ? "" : row.subject,
    db.mail ? "" : row.body,
    row.message_id,
    row.reply_to_mail_id,
    row.status,
    row.created_at,
    row.sent_at,
    row.delete_at,
    row.deleted_at ?? null,
  );
}

export function insertOutgoingAttachment(
  db: Db,
  row: OutgoingAttachmentRow,
): void {
  db.run(
    `INSERT INTO outgoing_attachments (id, outgoing_mail_id, name, type, size, content_key)
      VALUES (?, ?, ?, ?, ?, ?)`,
    row.id,
    row.outgoing_mail_id,
    db.mail ? "" : row.name,
    db.mail ? "" : row.type,
    row.size,
    row.content_key,
  );
}

export function findOutgoingMail(
  db: Db,
  id: OutgoingMailId,
): OutgoingMailRow | null {
  const row = db.first(
    OutgoingMailRow,
    "SELECT * FROM outgoing_mails WHERE id = ?",
    id,
  );
  if (!row || !db.mail) return row;
  const head = db.mail.outgoing.headers.get(id),
    detail = db.mail.outgoing.details.get(id);
  if (!head || !detail) return null;
  return { ...row, ...head, body: detail.body };
}

export function listOutgoingAttachments(
  db: Db,
  outgoingMailId: OutgoingMailId,
): OutgoingAttachmentRow[] {
  return db
    .all(
      OutgoingAttachmentRow,
      "SELECT * FROM outgoing_attachments WHERE outgoing_mail_id = ? ORDER BY id",
      outgoingMailId,
    )
    .map((row) => openedFile(db, row));
}

function openedFile(db: Db, row: OutgoingAttachmentRow) {
  if (!db.mail) return row;
  if (
    row.content_key !==
    outgoingAttachmentKey(db.mail.keys.owner, row.outgoing_mail_id, row.id)
  )
    throw Error("Invalid outgoing attachment path");
  return { ...row, ...db.mail.outgoing.file(row.outgoing_mail_id, row.id) };
}

export function findOutgoingAttachment(
  db: Db,
  id: OutgoingAttachmentId,
): OutgoingAttachmentRow | null {
  const row = db.first(
    OutgoingAttachmentRow,
    "SELECT * FROM outgoing_attachments WHERE id = ?",
    id,
  );
  return row ? openedFile(db, row) : null;
}

/** Mark an outgoing mail as sent and store the Message-ID assigned at send time. */
export function markOutgoingMailSent(
  db: Db,
  id: OutgoingMailId,
  messageId: string,
  sentAt: number,
): void {
  db.run(
    "UPDATE outgoing_mails SET status = 'sent', message_id = ?, sent_at = ? WHERE id = ?",
    messageId,
    sentAt,
    id,
  );
}

export function updateOutgoingMailStatus(
  db: Db,
  id: OutgoingMailId,
  status: OutgoingStatus,
): void {
  db.run("UPDATE outgoing_mails SET status = ? WHERE id = ?", status, id);
}

/** Total recipient count sent by an agent since a timestamp (UTC day start). */
export function countSentRecipientsSince(
  db: Db,
  agentId: AgentId,
  sinceMs: number,
): number {
  return (
    db.first(
      z.object({ total: z.number().int() }),
      `SELECT COALESCE(SUM(recipient_count), 0) AS total
        FROM outgoing_mails
        WHERE agent_id = ? AND status = 'sent' AND sent_at >= ?`,
      agentId,
      sinceMs,
    )?.total ?? 0
  );
}

/** Sent mails within the reply window, newest first, for matching replies. */
export function listSentCandidatesSince(
  db: Db,
  sinceMs: number,
): OutgoingMailRow[] {
  return db
    .all(
      OutgoingMailRow,
      `SELECT * FROM outgoing_mails
      WHERE status = 'sent' AND sent_at >= ?
      ORDER BY sent_at DESC, id DESC`,
      sinceMs,
    )
    .map((row) => ({ ...row, ...db.mail?.outgoing.headers.get(row.id) }));
}

const Flag = z.union([z.literal(0), z.literal(1)]).transform((n) => n === 1);

export const ScreenOutgoingRow = z.object({
  id: OutgoingMailId,
  agent_id: AgentId,
  agent_name: z.string(),
  agent_avatar: z.string().nullable(),
  from_address_id: AddressId,
  from_address: z.string(),
  to: StringList,
  cc: StringList,
  subject: z.string(),
  status: z.enum(OUTGOING_STATUSES),
  created_at: z.number().int(),
  sent_at: z.number().int().nullable(),
  delete_at: z.number().int().nullable(),
  has_attachments: Flag,
});
export type ScreenOutgoingRow = z.output<typeof ScreenOutgoingRow>;

/** List non-deleted outgoing mails for the human screen (S11 Sent/Action/All), newest first. */
type SentFilter = {
  agent_id: AgentId | null;
  address_id: AddressId | null;
  query: string | null;
  before: { at: number; id: string } | null;
  limit: number;
  only_ids?: readonly OutgoingMailId[];
  /** True lists only the deleted ones (the trash tab). */
  deleted?: boolean;
};
export async function prepareSentPage(db: Db, filter: SentFilter) {
  const view = db.mail?.outgoing;
  if (!view) return;
  const query = filter.query?.toLowerCase();
  let before = filter.before,
    found = 0;
  while (found < filter.limit) {
    const batch = sentRows(db, {
      ...filter,
      before,
      query: null,
      limit: Math.min(64, filter.limit - found),
    });
    if (!batch.length) return;
    await Promise.all(batch.map((row) => view.open(db, row.id, false)));
    for (const row of batch) {
      const head = view.headers.get(row.id);
      if (!head) continue;
      if (
        !query ||
        [...head.to, ...head.cc, head.subject, row.from_address].some((v) =>
          v.toLowerCase().includes(query),
        )
      )
        found++;
      else view.headers.delete(row.id);
    }
    const last = batch.at(-1);
    if (!last) return;
    before = { at: last.sent_at ?? last.created_at, id: last.id };
  }
}

export function listScreenOutgoingMails(
  db: Db,
  filter: SentFilter,
): ScreenOutgoingRow[] {
  if (!db.mail) return sentRows(db, filter);
  const view = db.mail.outgoing;
  const ids = [...view.headers.keys()]
    .map((id) => OutgoingMailId.parse(id))
    .filter((id) => !filter.only_ids || filter.only_ids.includes(id));
  return sentRows(db, { ...filter, query: null, only_ids: ids }).map((row) => ({
    ...row,
    ...view.headers.get(row.id),
  }));
}
function sentRows(db: Db, filter: SentFilter): ScreenOutgoingRow[] {
  if (filter.only_ids !== undefined && filter.only_ids.length === 0) {
    return [];
  }
  const conditions: string[] = [
    filter.deleted === true
      ? "o.deleted_at IS NOT NULL"
      : "o.deleted_at IS NULL",
  ];
  const params: (string | number | null)[] = [];
  if (filter.only_ids !== undefined) {
    conditions.push("o.id IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(filter.only_ids));
  }
  if (filter.agent_id !== null) {
    conditions.push("o.agent_id = ?");
    params.push(filter.agent_id);
  }
  if (filter.address_id !== null) {
    conditions.push("o.from_address_id = ?");
    params.push(filter.address_id);
  }
  if (filter.query !== null && filter.query !== "") {
    const pattern = `%${filter.query.toLowerCase()}%`;
    conditions.push(
      '(LOWER(o."to") LIKE ? OR LOWER(o.cc) LIKE ? OR LOWER(o.subject) LIKE ? OR LOWER(a.address) LIKE ?)',
    );
    params.push(pattern, pattern, pattern, pattern);
  }
  if (filter.before !== null) {
    conditions.push(
      "(COALESCE(o.sent_at, o.created_at) < ? OR (COALESCE(o.sent_at, o.created_at) = ? AND o.id < ?))",
    );
    params.push(filter.before.at, filter.before.at, filter.before.id);
  }
  const where = `WHERE ${conditions.join(" AND ")}`;
  return db.all(
    ScreenOutgoingRow,
    `SELECT o.id, o.agent_id, ag.name AS agent_name, ag.avatar AS agent_avatar, o.from_address_id,
        a.address AS from_address, o."to", o.cc, o.subject, o.status,
        o.created_at, o.sent_at, o.delete_at,
        EXISTS (SELECT 1 FROM outgoing_attachments oa WHERE oa.outgoing_mail_id = o.id) AS has_attachments
      FROM outgoing_mails o
      JOIN addresses a ON a.id = o.from_address_id
      JOIN agents ag ON ag.id = o.agent_id
      ${where}
      ORDER BY COALESCE(o.sent_at, o.created_at) DESC, o.id DESC
      LIMIT ?`,
    ...params,
    filter.limit,
  );
}

/** Soft-delete a non-waiting outgoing mail so the user can undo the removal. */
export function softDeleteOutgoingMail(
  db: Db,
  id: OutgoingMailId,
  at: number,
): boolean {
  return (
    db.run(
      "UPDATE outgoing_mails SET deleted_at = ? WHERE id = ? AND status != 'waiting' AND deleted_at IS NULL",
      at,
      id,
    ) > 0
  );
}

/** Restore a soft-deleted outgoing mail. */
export function restoreDeletedOutgoingMail(
  db: Db,
  id: OutgoingMailId,
): boolean {
  return (
    db.run(
      "UPDATE outgoing_mails SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL",
      id,
    ) > 0
  );
}

/** A sent or ended mail past its keep period, with the R2 keys of its attachments. */
export type DueOutgoingMail = { id: OutgoingMailId; file_keys: string[] };

/**
 * Outgoing mails whose keep period ended at `now`, oldest first. A mail still
 * waiting for approval is left until it ends.
 */
export function listOutgoingMailsDueForDeletion(
  db: Db,
  now: number,
  limit: number,
): DueOutgoingMail[] {
  const mails = db.all(
    z.object({ id: OutgoingMailId }),
    `SELECT id FROM outgoing_mails
      WHERE delete_at IS NOT NULL AND delete_at <= ? AND status <> 'waiting'
      ORDER BY delete_at, id LIMIT ?`,
    now,
    limit,
  );
  return mails.map((mail) => ({
    id: mail.id,
    file_keys: listOutgoingAttachments(db, mail.id).map((a) => a.content_key),
  }));
}

/**
 * Delete outgoing mails with their attachments. A received reply to one of
 * them keeps its own row and loses the link.
 */
export function deleteOutgoingMails(
  db: Db,
  ids: readonly OutgoingMailId[],
): void {
  for (const id of ids) {
    db.run("DELETE FROM outgoing_attachments WHERE outgoing_mail_id = ?", id);
    db.run(
      "UPDATE mails SET reply_to_outgoing_id = NULL WHERE reply_to_outgoing_id = ?",
      id,
    );
    db.run("DELETE FROM outgoing_mails WHERE id = ?", id);
  }
}

/** Recipients of the mails an agent asked to send from dedicated addresses since `since`. */
export function listDedicatedOutgoingRecipientsSince(
  db: Db,
  agentId: AgentId,
  since: number,
): string[][] {
  return db
    .all(
      z.object({ id: OutgoingMailId, to: StringList, cc: StringList }),
      `SELECT o.id,o."to", o.cc FROM outgoing_mails o
        JOIN addresses a ON a.id = o.from_address_id
        WHERE o.agent_id = ? AND o.created_at >= ? AND a.kind = 'dedicated'`,
      agentId,
      since,
    )
    .map((row) => {
      const opened = db.mail?.outgoing.headers.get(row.id) ?? row;
      return [...opened.to, ...opened.cc];
    });
}

/** Cancel an agent's mails still waiting for approval. */
export function cancelWaitingOutgoingMailsByAgent(
  db: Db,
  agentId: AgentId,
): void {
  db.run(
    "UPDATE outgoing_mails SET status = 'cancelled' WHERE agent_id = ? AND status = 'waiting'",
    agentId,
  );
}

/**
 * Set when every outgoing mail is deleted, counting the keep period from when
 * it was made. Null keeps them forever.
 */
export function setOutgoingMailsDeleteAt(db: Db, keepMs: number | null): void {
  db.run(
    "UPDATE outgoing_mails SET delete_at = CASE WHEN ? IS NULL THEN NULL ELSE created_at + ? END",
    keepMs,
    keepMs,
  );
}
