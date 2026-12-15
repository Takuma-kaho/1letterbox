// The mails and attachments tables, and the one place that decides which
// mails an agent may read.
// See docs/04_design/02_internal/01_data_structure.md「3-19. `mails`」「3-20. `attachments`」 and
// docs/04_design/02_internal/03_processing_logic.md「4. 見せる範囲の判定」
import { z } from "zod";
import {
  ATTACHMENT_BLOCKS,
  MAIL_KINDS,
  MAIL_STATUSES,
  QUARANTINE_REASONS,
  RISK_REASONS,
} from "../shared/codes";
import type {
  MailKind,
  MailStatus,
  QuarantineReason,
  RiskReason,
} from "../shared/codes";
import {
  AddressId,
  AgentId,
  AttachmentId,
  MailId,
  OutgoingMailId,
} from "../shared/ids";
import type { Db } from "./db";
import { rawMailKey } from "./files";

const Flag = z.union([z.literal(0), z.literal(1)]).transform((n) => n === 1);

/** The risk reasons, kept as a JSON list. Null (no label) reads as an empty list. */
const Risk = z
  .string()
  .nullable()
  .transform((text): unknown => (text === null ? [] : JSON.parse(text)))
  .pipe(z.array(z.enum(RISK_REASONS)));

function riskColumn(risk: readonly RiskReason[]): string | null {
  return risk.length === 0 ? null : JSON.stringify(risk);
}

export const MailRow = z.object({
  id: MailId,
  address_id: AddressId,
  from_address: z.string(),
  sender_verified: Flag,
  subject: z.string(),
  agent_text: z.string(),
  raw_key: z.string(),
  message_id: z.string().nullable(),
  in_reply_to: z.string().nullable(),
  references: z.string().nullable(),
  reply_to_outgoing_id: OutgoingMailId.nullable(),
  kind: z.enum(MAIL_KINDS),
  risk: Risk,
  status: z.enum(MAIL_STATUSES),
  quarantine_reason: z.enum(QUARANTINE_REASONS).nullable(),
  hidden_from_agents: Flag,
  received_at: z.number().int(),
  delete_at: z.number().int().nullable(),
  owner_read_at: z.number().int().nullable(),
});
export type MailRow = z.output<typeof MailRow>;

export type NewMailRow = Omit<MailRow, "owner_read_at"> & {
  owner_read_at?: number | null;
};

export function insertMail(db: Db, row: NewMailRow): void {
  db.run(
    `INSERT INTO mails (id, address_id, from_address, sender_verified, subject, agent_text, raw_key,
      message_id, in_reply_to, "references", reply_to_outgoing_id, kind, risk, status,
      quarantine_reason, hidden_from_agents, received_at, delete_at, owner_read_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.address_id,
    row.from_address,
    row.sender_verified ? 1 : 0,
    row.subject,
    row.agent_text,
    row.raw_key,
    row.message_id,
    row.in_reply_to,
    row.references,
    row.reply_to_outgoing_id,
    row.kind,
    riskColumn(row.risk),
    row.status,
    row.quarantine_reason,
    row.hidden_from_agents ? 1 : 0,
    row.received_at,
    row.delete_at,
    row.owner_read_at ?? null,
  );
}

export const AttachmentRow = z.object({
  id: AttachmentId,
  mail_id: MailId,
  name: z.string(),
  type: z.string(),
  size: z.number().int(),
  content_key: z.string(),
  /** Why the file is never given; null when it may be or was not checked yet. */
  blocked: z.enum(ATTACHMENT_BLOCKS).nullable(),
  /** Whether its content was checked. Files kept before v2 are checked when asked for. */
  checked: Flag,
});
export type AttachmentRow = z.infer<typeof AttachmentRow>;

export function insertAttachment(db: Db, row: AttachmentRow): void {
  db.run(
    "INSERT INTO attachments (id, mail_id, name, type, size, content_key, blocked, checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    row.id,
    row.mail_id,
    row.name,
    row.type,
    row.size,
    row.content_key,
    row.blocked,
    row.checked ? 1 : 0,
  );
}

/** Keep what checking the content of a file kept before v2 found. */
export function markAttachmentChecked(
  db: Db,
  attachmentId: AttachmentId,
  blocked: AttachmentRow["blocked"],
): void {
  db.run(
    "UPDATE attachments SET blocked = ?, checked = 1 WHERE id = ?",
    blocked,
    attachmentId,
  );
}

/**
 * Whether a mail (alias m) may be read by the agent (alias me, with id and
 * auth_mails). In order (processing logic 4):
 *   1-2 quarantined, discarded, or hidden from agents: no
 *   3   an auth mail while the agent hides auth mails: no
 *   4   a view rule matches: yes
 *   5   a reply to a mail the agent sent, from an address it can still send from: yes
 * A rule matches when every condition it has matches. The service condition
 * matches the sender's domain or a subdomain of a domain of the service.
 */
const VISIBLE = `
  m.status = 'normal' AND m.hidden_from_agents = 0
  AND (m.kind != 'auth' OR me.auth_mails = 'shown')
  AND (
    EXISTS (
      SELECT 1 FROM view_rules r
      WHERE r.agent_id = me.id
        AND (r.address_id IS NULL OR r.address_id = m.address_id)
        AND (r.sender IS NULL OR r.sender = m.from_address)
        AND (r.mail_kind IS NULL OR r.mail_kind = m.kind)
        AND (r.service_id IS NULL OR EXISTS (
          SELECT 1 FROM service_domains sd
          WHERE sd.service_id = r.service_id
            AND (substr(m.from_address, instr(m.from_address, '@') + 1) = sd.domain
              OR substr(m.from_address, -length(sd.domain) - 1) = '.' || sd.domain)
        ))
    )
    OR EXISTS (
      SELECT 1 FROM outgoing_mails o JOIN addresses fa ON fa.id = o.from_address_id
      WHERE o.id = m.reply_to_outgoing_id AND o.agent_id = me.id
        AND (
          (fa.kind = 'dedicated' AND fa.status = 'active' AND EXISTS (
            SELECT 1 FROM ledger_entries l
            WHERE l.address_id = fa.id AND l.agent_id = me.id AND l.source = 'issued'
          ))
          OR (fa.kind = 'personal' AND EXISTS (
            SELECT 1 FROM personal_senders ps
            WHERE ps.agent_id = me.id AND ps.address_id = fa.id
          ))
        )
    )
  )`;

// Only bound parameters carry decrypted strings. SQLite joins a bounded
// in-memory page to the live row, so visibility and status are checked at use.
function mailSource(db: Db, id?: MailId) {
  const view = db.mail;
  if (!view) return { source: "mails", params: [] };
  const heads = id === undefined ? [...view.heads] : [[id, view.heads.get(id)]];
  return {
    source: `(SELECT r.id,r.address_id,r.sender_verified,r.agent_text,r.raw_key,
 r.message_id,r.in_reply_to,r."references",r.reply_to_outgoing_id,r.kind,r.status,
 r.quarantine_reason,r.hidden_from_agents,r.received_at,r.delete_at,r.risk,r.owner_read_at,
 json_extract(h.value,'$.from_address') from_address,json_extract(h.value,'$.subject') subject
 FROM json_each(?) h CROSS JOIN mails r ON r.id=h.key)`,
    params: [JSON.stringify(Object.fromEntries(heads))],
  };
}

export const MailListItem = z.object({
  id: MailId,
  address: z.string(),
  from_address: z.string(),
  sender_verified: Flag,
  subject: z.string(),
  kind: z.enum(MAIL_KINDS),
  risk: Risk,
  received_at: z.number().int(),
  has_attachments: Flag,
});
export type MailListItem = z.output<typeof MailListItem>;

/** Mails the agent may read, newest first. `before` is the cursor of the previous page. */
export function listVisibleMails(
  db: Db,
  agentId: AgentId,
  filter: {
    address_id: AddressId | null;
    from: string | null;
    kind: MailKind | null;
    since: number | null;
    before: { at: number; id: MailId } | null;
    limit: number;
  },
): MailListItem[] {
  const { address_id, from, kind, since, before, limit } = filter;
  const { source, params } = mailSource(db);
  return db.all(
    MailListItem,
    `WITH me AS (SELECT id, auth_mails FROM agents WHERE id = ?)
    SELECT m.id, a.address, m.from_address, m.sender_verified, m.subject, m.kind, m.risk, m.received_at,
      EXISTS (SELECT 1 FROM attachments t WHERE t.mail_id = m.id) AS has_attachments
    FROM ${source} m JOIN addresses a ON a.id = m.address_id, me
    WHERE ${VISIBLE}
      AND (? IS NULL OR m.address_id = ?)
      AND (? IS NULL OR m.from_address = ?)
      AND (? IS NULL OR m.kind = ?)
      AND (? IS NULL OR m.received_at >= ?)
      AND (? IS NULL OR m.received_at < ? OR (m.received_at = ? AND m.id < ?))
    ORDER BY m.received_at DESC, m.id DESC
    LIMIT ?`,
    agentId,
    ...params,
    address_id,
    address_id,
    from,
    from,
    kind,
    kind,
    since,
    since,
    before?.at ?? null,
    before?.at ?? null,
    before?.at ?? null,
    before?.id ?? null,
    limit,
  );
}

export function mailExists(db: Db, id: MailId): boolean {
  return (
    db.first(
      z.object({ id: MailId }),
      "SELECT id FROM mails WHERE id = ?",
      id,
    ) !== null
  );
}

export function findMail(db: Db, id: MailId): MailRow | null {
  const row = db.first(MailRow, "SELECT * FROM mails WHERE id = ?", id);
  return row && db.mail
    ? {
        ...row,
        raw_key: rawMailKey(db.mail.keys.owner, id),
        ...db.mail.heads.get(id),
        ...db.mail.details.get(id),
      }
    : row;
}

/** A mail the agent may read, or null when it is out of reach or does not exist. */
export function findVisibleMail(
  db: Db,
  agentId: AgentId,
  mailId: MailId,
): MailRow | null {
  const { source, params } = mailSource(db, mailId);
  const row = db.first(
    MailRow,
    `WITH me AS (SELECT id, auth_mails FROM agents WHERE id = ?)
    SELECT m.* FROM ${source} m, me WHERE m.id = ? AND ${VISIBLE}`,
    agentId,
    ...params,
    mailId,
  );
  return row && db.mail ? { ...row, ...db.mail.details.get(mailId) } : row;
}

/**
 * Whether the agent may read a mail from this address that is safe to answer
 * without asking: its sender was verified and it has no suspicious signs.
 * Sending to such an address counts as within the send range (a reply).
 */
export function hasAnswerableMailFrom(
  db: Db,
  agentId: AgentId,
  address: string,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      `WITH me AS (SELECT id, auth_mails FROM agents WHERE id = ?)
      SELECT 1 AS found FROM mails m, me
      WHERE lower(m.from_address) = lower(?)
        AND m.sender_verified = 1 AND m.risk IS NULL
        AND ${VISIBLE}
      LIMIT 1`,
      agentId,
      address,
    ) !== null
  );
}

export function listAttachmentsByMail(db: Db, mailId: MailId): AttachmentRow[] {
  return db
    .all(
      AttachmentRow,
      "SELECT * FROM attachments WHERE mail_id = ? ORDER BY id",
      mailId,
    )
    .map((row) => ({ ...row, ...db.mail?.names.get(row.id) }));
}

export function findAttachment(db: Db, id: AttachmentId): AttachmentRow | null {
  const row = db.first(
    AttachmentRow,
    "SELECT * FROM attachments WHERE id = ?",
    id,
  );
  if (!row || !db.mail) return row;
  const metadata = db.mail.names.get(id);
  if (
    !metadata ||
    row.content_key !== db.mail.keys.owner + "/" + row.mail_id + "/" + id
  )
    return null;
  return { ...row, ...metadata };
}

export function countQuarantinedMails(db: Db): number {
  return (
    db.first(
      z.object({ n: z.number().int() }),
      "SELECT COUNT(*) AS n FROM mails WHERE status = 'quarantined'",
    )?.n ?? 0
  );
}

/**
 * For each agent, the mails that came in [from, to) to addresses it owns and
 * paused itself, and were quarantined for it (N08).
 */
export function countMailsToAgentPausedAddresses(
  db: Db,
  from: number,
  to: number,
): { agent_id: AgentId; count: number }[] {
  return db.all(
    z.object({ agent_id: AgentId, count: z.number().int() }),
    `SELECT l.agent_id AS agent_id, COUNT(DISTINCT m.id) AS count
      FROM mails m
      JOIN addresses a ON a.id = m.address_id
      JOIN ledger_entries l ON l.address_id = a.id AND l.source = 'issued'
      WHERE a.status = 'paused' AND a.paused_by = 'agent'
        AND m.quarantine_reason = 'paused_address'
        AND m.received_at >= ? AND m.received_at < ?
      GROUP BY l.agent_id
      ORDER BY l.agent_id`,
    from,
    to,
  );
}

/** Hide every mail at an address from agents (kept for the user until retention ends). */
export function hideMailsByAddress(db: Db, addressId: AddressId): void {
  db.run(
    "UPDATE mails SET hidden_from_agents = 1 WHERE address_id = ?",
    addressId,
  );
}

export const ScreenMailRow = z.object({
  id: MailId,
  address_id: AddressId,
  address: z.string(),
  from_address: z.string(),
  subject: z.string(),
  received_at: z.number().int(),
  delete_at: z.number().int().nullable(),
  owner_read_at: z.number().int().nullable(),
  kind: z.enum(MAIL_KINDS),
  status: z.enum(MAIL_STATUSES),
  hidden_from_agents: Flag,
  sender_verified: Flag,
  risk: Risk,
  has_attachments: Flag,
});
export type ScreenMailRow = z.output<typeof ScreenMailRow>;

function escapeLike(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}

/**
 * List mails for the human screen (S11 / S05), newest first.
 * `inbox` shows normal mails; `quarantine` shows quarantined mails; `action`
 * shows quarantined mails plus received mails in `pending_mail_ids`; `all`
 * shows every non-discarded mail; `trash` shows the discarded ones, which
 * the user can still restore until the retention period ends.
 */
export function listScreenMails(
  db: Db,
  filter: {
    tab: "inbox" | "all" | "quarantine" | "action" | "trash";
    agent_id: AgentId | null;
    address_id: AddressId | null;
    kind: MailKind | null;
    query: string | null;
    before: { at: number; id: string } | null;
    limit: number;
    pending_mail_ids?: readonly MailId[];
  },
): ScreenMailRow[] {
  const pendingIds = filter.pending_mail_ids ?? [];
  let statusClause: string;
  const params: (string | number | null)[] = [];
  if (filter.tab === "quarantine") {
    statusClause = "m.status = 'quarantined'";
  } else if (filter.tab === "action") {
    if (pendingIds.length > 0) {
      const marks = pendingIds.map(() => "?").join(", ");
      statusClause = `(m.status = 'quarantined' OR (m.status != 'discarded' AND m.id IN (${marks})))`;
      params.push(...pendingIds);
    } else {
      statusClause = "m.status = 'quarantined'";
    }
  } else if (filter.tab === "all") {
    statusClause = "m.status != 'discarded'";
  } else if (filter.tab === "trash") {
    statusClause = "m.status = 'discarded'";
  } else {
    statusClause = "m.status = 'normal'";
  }
  const likePattern =
    filter.query === null
      ? null
      : `%${escapeLike(filter.query.toLowerCase())}%`;

  const agentClause =
    filter.agent_id === null
      ? ""
      : `AND (
          EXISTS (
            SELECT 1 FROM agents me WHERE me.id = ? AND ${VISIBLE}
          )
          OR (m.status = 'quarantined' AND (
            m.address_id IN (SELECT address_id FROM ledger_entries WHERE agent_id = ? AND source = 'issued')
            OR m.address_id IN (SELECT address_id FROM view_rules WHERE agent_id = ? AND origin = 'shared' AND address_id IS NOT NULL)
          ))
        )`;

  if (filter.agent_id !== null) {
    params.push(filter.agent_id, filter.agent_id, filter.agent_id);
  }
  params.push(
    filter.address_id,
    filter.address_id,
    filter.kind,
    filter.kind,
    likePattern,
    likePattern,
    likePattern,
    filter.before?.at ?? null,
    filter.before?.at ?? null,
    filter.before?.at ?? null,
    filter.before?.id ?? null,
    filter.limit,
  );

  const source = mailSource(db);
  return db.all(
    ScreenMailRow,
    `SELECT m.id, m.address_id, a.address, m.from_address, m.subject, m.received_at, m.delete_at,
        m.owner_read_at, m.kind, m.status, m.hidden_from_agents, m.sender_verified, m.risk,
        EXISTS (SELECT 1 FROM attachments t WHERE t.mail_id = m.id) AS has_attachments
      FROM ${source.source} m JOIN addresses a ON a.id = m.address_id
      WHERE ${statusClause}
        ${agentClause}
        AND (? IS NULL OR m.address_id = ?)
        AND (? IS NULL OR m.kind = ?)
        AND (? IS NULL OR lower(m.from_address) LIKE ? ESCAPE '\\' OR lower(m.subject) LIKE ? ESCAPE '\\')
        AND (? IS NULL OR m.received_at < ? OR (m.received_at = ? AND m.id < ?))
      ORDER BY m.received_at DESC, m.id DESC
      LIMIT ?`,
    ...source.params,
    ...params,
  );
}

/**
 * Non-revoked agents that can read this mail (or, for a quarantined mail, the
 * address owner and shared agents that would receive it upon release).
 */
export function listReadableAgentsForMail(
  db: Db,
  mail: Pick<MailRow, "id" | "address_id" | "status">,
): { agent_id: AgentId; name: string; avatar: string | null }[] {
  if (mail.status === "quarantined") {
    return db.all(
      z.object({
        agent_id: AgentId,
        name: z.string(),
        avatar: z.string().nullable(),
      }),
      `SELECT DISTINCT a.id AS agent_id, a.name, a.avatar
        FROM agents a
        WHERE a.status != 'revoked' AND (
          a.id IN (SELECT agent_id FROM ledger_entries WHERE address_id = ? AND source = 'issued')
          OR a.id IN (SELECT agent_id FROM view_rules WHERE address_id = ? AND origin = 'shared')
        )
        ORDER BY a.name, a.id`,
      mail.address_id,
      mail.address_id,
    );
  }
  const source = mailSource(db, mail.id);
  return db.all(
    z.object({
      agent_id: AgentId,
      name: z.string(),
      avatar: z.string().nullable(),
    }),
    `SELECT me.id AS agent_id, me.name, me.avatar
      FROM agents me, ${source.source} m
      WHERE m.id = ? AND me.status != 'revoked' AND ${VISIBLE}
      ORDER BY me.name, me.id`,
    ...source.params,
    mail.id,
  );
}

/** Record when the owner first opened a received mail in S11. */
export function markMailRead(db: Db, mailId: MailId, at: number): void {
  db.run(
    "UPDATE mails SET owner_read_at = ? WHERE id = ? AND owner_read_at IS NULL",
    at,
    mailId,
  );
}

/** Toggle whether one received mail is hidden from agents. */
export function setMailHiddenFromAgents(
  db: Db,
  mailId: MailId,
  hidden: boolean,
): boolean {
  return (
    db.run(
      "UPDATE mails SET hidden_from_agents = ? WHERE id = ? AND status != 'discarded'",
      hidden ? 1 : 0,
      mailId,
    ) > 0
  );
}

/** Reclassify existing received mails from one normalised sender address. */
export function updateMailsKindBySender(
  db: Db,
  sender: string,
  kind: MailKind,
): void {
  db.run(
    "UPDATE mails SET kind = ? WHERE lower(from_address) = ?",
    kind,
    sender.toLowerCase(),
  );
}

/** Soft-delete a normal or quarantined received mail (preserving quarantine_reason for undo). */
export function softDeleteMail(db: Db, mailId: MailId): boolean {
  return (
    db.run(
      "UPDATE mails SET status = 'discarded' WHERE id = ? AND status IN ('normal', 'quarantined')",
      mailId,
    ) > 0
  );
}

/** Restore a soft-deleted received mail back to its prior status. */
export function restoreDeletedMail(db: Db, mailId: MailId): boolean {
  return (
    db.run(
      `UPDATE mails
        SET status = CASE WHEN quarantine_reason IS NOT NULL THEN 'quarantined' ELSE 'normal' END
        WHERE id = ? AND status = 'discarded'`,
      mailId,
    ) > 0
  );
}

export function updateMailStatus(
  db: Db,
  mailId: MailId,
  fromStatus: MailStatus,
  toStatus: MailStatus,
  quarantineReason: QuarantineReason | null,
  deleteAt?: number | null,
): boolean {
  if (deleteAt === undefined) {
    return (
      db.run(
        "UPDATE mails SET status = ?, quarantine_reason = ? WHERE id = ? AND status = ?",
        toStatus,
        quarantineReason,
        mailId,
        fromStatus,
      ) > 0
    );
  }
  return (
    db.run(
      "UPDATE mails SET status = ?, quarantine_reason = ?, delete_at = ? WHERE id = ? AND status = ?",
      toStatus,
      quarantineReason,
      deleteAt,
      mailId,
      fromStatus,
    ) > 0
  );
}

/** A mail past its keep period, with the R2 keys of its raw mail and attachments. */
export type DueMail = { id: MailId; file_keys: string[] };

/**
 * Mails whose keep period ended at `now`, oldest first, with the keys of
 * their files in R2.
 */
export function listMailsDueForDeletion(
  db: Db,
  now: number,
  limit: number,
): DueMail[] {
  const mails = db.all(
    z.object({ id: MailId, raw_key: z.string() }),
    `SELECT id, raw_key FROM mails
      WHERE delete_at IS NOT NULL AND delete_at <= ?
      ORDER BY delete_at, id LIMIT ?`,
    now,
    limit,
  );
  return mails.map((mail) => ({
    id: mail.id,
    file_keys: [
      mail.raw_key,
      ...listAttachmentsByMail(db, mail.id).map((a) => a.content_key),
    ],
  }));
}

/**
 * Delete mails with their attachments and codes. A mail sent in reply to one
 * of them keeps its own row and loses the link.
 */
export function deleteMails(db: Db, ids: readonly MailId[]): void {
  for (const id of ids) {
    db.run("DELETE FROM codes WHERE mail_id = ?", id);
    db.run("DELETE FROM attachments WHERE mail_id = ?", id);
    db.run(
      "UPDATE outgoing_mails SET reply_to_mail_id = NULL WHERE reply_to_mail_id = ?",
      id,
    );
    db.run("DELETE FROM mails WHERE id = ?", id);
  }
}

/**
 * Set when every received mail is deleted, counting the keep period from when
 * it arrived. Null keeps them forever.
 */
export function setMailsDeleteAt(db: Db, keepMs: number | null): void {
  db.run(
    "UPDATE mails SET delete_at = CASE WHEN ? IS NULL THEN NULL ELSE received_at + ? END",
    keepMs,
    keepMs,
  );
}
