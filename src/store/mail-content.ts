import { OutgoingContent } from "./outgoing-content";
// Hosted mail data. SQLite keeps lifecycle fields and opaque identifiers.
// Only the per-call view holds opened headers. It is never attached to the DO.
import { z } from "zod";
import { PrivateAttachmentRules } from "./private-attachment-rules";
import { MailId, AttachmentId, AddressId, AgentId } from "../shared/ids";
import type { ApprovalRow } from "./approval-requests";
import type { Db, Row } from "./db";
import { mailCandidates, type MailFilter } from "./mail-filter";
import { openSender, SenderBox } from "./sender-secrets";
import type { MailKeys } from "./mail-keys";

const Header = z.object({ from_address: z.string(), subject: z.string() });
const Detail = z.object({
  agent_text: z.string(),
  message_id: z.string().nullable(),
  in_reply_to: z.string().nullable(),
  references: z.string().nullable(),
});
const FileName = z.object({ name: z.string(), type: z.string() });
type Header = z.infer<typeof Header>;
type Detail = z.infer<typeof Detail>;
type FileName = z.infer<typeof FileName>;
const Box = z.object({
  id: MailId,
  address_id: AddressId,
  version: z.number(),
  header: z.instanceof(ArrayBuffer),
});
const FileBox = z.object({
  id: AttachmentId,
  mail_id: MailId,
  version: z.number(),
  metadata: z.instanceof(ArrayBuffer),
});
type Box = z.infer<typeof Box>;
type FileBox = z.infer<typeof FileBox>;

export function installMailStorage(db: Db) {
  db.transaction(() => {
    db.run(`CREATE TABLE IF NOT EXISTS outgoing_boxes (
 id TEXT PRIMARY KEY REFERENCES outgoing_mails(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, header BLOB NOT NULL, detail BLOB NOT NULL)`);
    db.run(`CREATE TABLE IF NOT EXISTS outgoing_contacts (
 tag TEXT NOT NULL, id TEXT NOT NULL REFERENCES outgoing_mails(id) ON DELETE CASCADE,
 PRIMARY KEY(tag,id))`);
    db.run(`CREATE TABLE IF NOT EXISTS mail_boxes (
 mail_id TEXT PRIMARY KEY REFERENCES mails(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, header BLOB NOT NULL, detail BLOB NOT NULL)`);
    if (
      !db.first(
        z.object({ name: z.string() }),
        "SELECT name FROM sqlite_master WHERE name='reply_senders'",
      )
    ) {
      db.run(
        "CREATE TABLE reply_senders(mail_id TEXT PRIMARY KEY REFERENCES mails(id) ON DELETE CASCADE, tag TEXT)",
      );
      db.run("CREATE INDEX reply_sender_lookup ON reply_senders(tag,mail_id)");
      // Pre-index mail is still checked against its authenticated header.
      db.run(
        "INSERT INTO reply_senders(mail_id) SELECT mail_id FROM mail_boxes",
      );
    }
    db.run(`CREATE TABLE IF NOT EXISTS sender_kind_boxes (
 tag TEXT PRIMARY KEY REFERENCES sender_kinds(sender) ON DELETE CASCADE,
 version INTEGER NOT NULL, box BLOB NOT NULL)`);
    db.run(`CREATE TABLE IF NOT EXISTS attachment_rule_boxes (
 rule_id TEXT PRIMARY KEY REFERENCES attachment_rules(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, box BLOB NOT NULL)`);
    db.run(`CREATE TABLE IF NOT EXISTS attachment_boxes (
 attachment_id TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, metadata BLOB NOT NULL)`);
    db.run(
      "CREATE INDEX IF NOT EXISTS mails_by_time_id ON mails(received_at DESC,id DESC)",
    );
    db.run(
      "CREATE INDEX IF NOT EXISTS mails_by_status_time ON mails(status,received_at DESC,id DESC)",
    );
  });
}

export async function sealMail(
  keys: MailKeys,
  id: MailId,
  address: AddressId,
  header: Header,
  detail: Detail,
  files: readonly (FileName & { id: AttachmentId })[],
) {
  const target = id + ":" + address;
  const [tag, head, body, metadata] = await Promise.all([
    keys.senderTag("reply", header.from_address.toLowerCase()),
    keys.seal("header", target, JSON.stringify(header)),
    keys.seal("detail", target, JSON.stringify(detail)),
    Promise.all(
      files.map(async ({ id: file, name, type }) => ({
        file,
        box: await keys.seal(
          "attachment",
          id + ":" + file,
          JSON.stringify({ name, type }),
        ),
      })),
    ),
  ]);
  return (db: Db) => {
    db.run(
      "INSERT INTO mail_boxes VALUES(?,?,?,?)",
      id,
      keys.version,
      head,
      body,
    );
    db.run("INSERT INTO reply_senders VALUES(?,?)", id, tag);
    for (const { file, box } of metadata)
      db.run(
        "INSERT INTO attachment_boxes VALUES(?,?,?)",
        file,
        keys.version,
        box,
      );
  };
}

const headers =
  "SELECT m.id,m.address_id,b.version,b.header FROM mails m JOIN mail_boxes b ON m.id=b.mail_id";
const files =
  "SELECT a.id,a.mail_id,b.version,b.metadata FROM attachments a JOIN attachment_boxes b ON a.id=b.attachment_id";
export class MailView {
  readonly senders = new Map<string, string>();
  readonly heads = new Map<string, Header>();
  readonly details = new Map<string, Detail>();
  readonly names = new Map<string, FileName>();
  readonly outgoing: OutgoingContent;
  readonly rules: PrivateAttachmentRules;
  constructor(readonly keys: MailKeys) {
    this.outgoing = new OutgoingContent(keys);
    this.rules = new PrivateAttachmentRules(keys);
  }
  private async header(row: Box) {
    return Header.parse(
      JSON.parse(
        await this.keys.open(
          row.version,
          "header",
          row.id + ":" + row.address_id,
          row.header,
        ),
      ),
    );
  }
  private async file(row: FileBox) {
    this.names.set(
      row.id,
      FileName.parse(
        JSON.parse(
          await this.keys.open(
            row.version,
            "attachment",
            row.mail_id + ":" + row.id,
            row.metadata,
          ),
        ),
      ),
    );
  }
  async one(db: Db, id: string, body = false, agent?: AgentId) {
    const row = db.first(Box, headers + " WHERE m.id=?", id);
    if (!row) return;
    const header = await this.header(row);
    this.heads.set(row.id, header);
    if (body) {
      const detail = db.first(
        z.object({ detail: z.instanceof(ArrayBuffer) }),
        "SELECT detail FROM mail_boxes WHERE mail_id=?",
        id,
      );
      if (detail)
        this.details.set(
          row.id,
          Detail.parse(
            JSON.parse(
              await this.keys.open(
                row.version,
                "detail",
                row.id + ":" + row.address_id,
                detail.detail,
              ),
            ),
          ),
        );
    }
    const attachments = db.all(FileBox, files + " WHERE a.mail_id=?", id);
    await Promise.all(attachments.map((r) => this.file(r)));
    if (agent && attachments.length)
      await this.rules.prepareMatch(agent, header.from_address);
  }
  // The index only narrows candidates. The opened header and live visibility
  // must agree both now and again inside the send transaction.
  async prepareReplies(
    db: Db,
    recipients: string[],
    eligible: (sender: string) => boolean,
  ) {
    const pending = new Set(recipients.map((s) => s.toLowerCase()));
    const tags = await Promise.all(
      [...pending].map((s) => this.keys.senderTag("reply", s)),
    );
    let after = "";
    while (pending.size) {
      const rows: Box[] = db.all(
        Box,
        headers +
          `
        JOIN reply_senders t ON t.mail_id=m.id
        WHERE (t.tag IN (SELECT value FROM json_each(?)) OR t.tag IS NULL)
        AND m.id>? AND m.sender_verified=1 AND m.risk IS NULL
        AND m.status='normal' AND m.hidden_from_agents=0
        ORDER BY m.id LIMIT 64`,
        JSON.stringify(tags),
        after,
      );
      for (const row of rows) {
        after = row.id;
        const head = await this.header(row);
        const from = head.from_address.toLowerCase();
        if (!pending.has(from)) continue;
        this.heads.set(row.id, head);
        if (eligible(from)) pending.delete(from);
        else this.heads.delete(row.id);
      }
      if (rows.length < 64) break;
    }
  }
  async attachment(db: Db, id: string, agent?: AgentId) {
    const row = db.first(
      z.object({ mail_id: MailId }),
      "SELECT mail_id FROM attachments WHERE id=?",
      id,
    );
    if (row) await this.one(db, row.mail_id, false, agent);
  }
  async approvals(db: Db) {
    for (const { target_id } of db.all(
      z.object({ target_id: z.string() }),
      "SELECT target_id FROM approval_requests WHERE kind='send' AND status='pending'",
    )) {
      await this.outgoing.open(db, target_id);
      const parent = db.first(
        z.object({ reply_to_mail_id: MailId.nullable() }),
        "SELECT reply_to_mail_id FROM outgoing_mails WHERE id=?",
        target_id,
      );
      if (parent?.reply_to_mail_id)
        await this.one(db, parent.reply_to_mail_id, true);
    }
    for (const { target_id, agent_id } of db.all(
      z.object({ target_id: MailId, agent_id: AgentId }),
      "SELECT DISTINCT target_id,agent_id FROM approval_requests WHERE kind='attachment' AND status='pending'",
    ))
      await this.one(db, target_id, false, agent_id);
  }
  // Only seal a rule for the pending attachment the user chose to remember.
  // Approval and sender verification are checked again by the transaction.
  async prepareAttachmentChoice(
    approval: ApprovalRow | null,
    remember?: boolean,
  ) {
    if (
      !remember ||
      approval?.kind !== "attachment" ||
      approval.status !== "pending" ||
      !approval.target_id
    )
      return;
    const sender = this.heads.get(approval.target_id)?.from_address;
    if (sender)
      await this.rules.prepareChoice(approval.agent_id, sender.toLowerCase());
  }
  async codes(db: Db, now: number, filter?: MailFilter) {
    this.senders.clear();
    const rows = db.all(
      Box,
      headers +
        " WHERE m.id IN (SELECT mail_id FROM codes WHERE status='pending' AND expires_at>?) AND (m.delete_at IS NULL OR m.delete_at>?) AND m.status='normal' AND (? IS NULL OR m.address_id=?) AND (? IS NULL OR m.received_at>=?)",
      now,
      now,
      filter?.address_id ?? null,
      filter?.address_id ?? null,
      filter?.since ?? null,
      filter?.since ?? null,
    );
    for (const r of rows)
      this.senders.set(r.id, (await this.header(r)).from_address);
  }
  // Run the same predicates on each bounded batch, retaining only matches.
  // The transaction checks the filtered page against live policy again.
  async page(
    db: Db,
    filter: MailFilter & {
      before: { at: number; id: string } | null;
      limit: number;
    },
    select: () => { id: MailId }[],
  ) {
    const keep = new Map<string, Header>();
    const pageRow = Box.extend({ received_at: z.number() });
    const { where, params } = mailCandidates(filter);
    const { limit } = filter;
    let cursor = filter.before;
    while (keep.size < limit) {
      const rows: z.infer<typeof pageRow>[] = db.all(
        pageRow,
        `SELECT m.id,m.address_id,m.received_at,b.version,b.header FROM mails m
 CROSS JOIN mail_boxes b ON m.id=b.mail_id
 WHERE ${where} ${cursor ? "AND (m.received_at,m.id)<(?,?)" : ""}
 ORDER BY m.received_at DESC,m.id DESC LIMIT 128`,
        ...params,
        ...(cursor ? [cursor.at, cursor.id] : []),
      );
      if (!rows.length) break;
      this.heads.clear();
      await Promise.all(
        rows.map(async (row) => this.heads.set(row.id, await this.header(row))),
      );
      for (const r of select()) {
        const value = this.heads.get(r.id);
        if (!value) throw new Error("Missing mail header");
        keep.set(r.id, value);
        if (keep.size === limit) break;
      }
      const last = rows.at(-1);
      if (!last || rows.length < 128) break;
      cursor = { at: last.received_at, id: last.id };
    }
    this.heads.clear();
    for (const [id, value] of keep) this.heads.set(id, value);
  }
  // A manual reclassification is rare. Open only headers, keeping matching
  // immutable IDs rather than a persistent sender index over the whole inbox.
  async fromSender(db: Db, sender: string) {
    const matches: MailId[] = [];
    let after = 0;
    const batchRow = Box.extend({ seq: z.number().int() });
    for (;;) {
      const rows: z.infer<typeof batchRow>[] = db.all(
        batchRow,
        `SELECT m.rowid seq,m.id,m.address_id,b.version,b.header
        FROM mails m CROSS JOIN mail_boxes b ON m.id=b.mail_id
        WHERE m.rowid>? ORDER BY m.rowid LIMIT 128`,
        after,
      );
      const batch = await Promise.all(rows.map((row) => this.header(row)));
      rows.forEach((row, i) => {
        if (batch[i]?.from_address.toLowerCase() === sender)
          matches.push(row.id);
        after = row.seq;
      });
      if (rows.length < 128) return matches;
    }
  }
  async exportRow(db: Db, table: string, row: Row): Promise<Row> {
    if (table === "outgoing_mails" || table === "outgoing_attachments")
      return this.outgoing.exportRow(db, table, row);
    if (table === "attachment_rules") return this.rules.exportRow(db, row);
    if (table === "sender_kinds" && typeof row.sender === "string") {
      const box = db.first(
        SenderBox,
        "SELECT version,box FROM sender_kind_boxes WHERE tag=?",
        row.sender,
      );
      if (!box) throw new Error("Missing sender label");
      return {
        ...row,
        sender: await openSender(this.keys, "kind", row.sender, box),
      };
    }
    if (table === "mails" && typeof row.id === "string") {
      await this.one(db, row.id, true);
      const value = {
        ...row,
        ...this.heads.get(row.id),
        ...this.details.get(row.id),
      };
      this.heads.clear();
      this.details.clear();
      this.names.clear();
      return value;
    }
    if (table === "attachments" && typeof row.id === "string") {
      const meta = db.first(FileBox, files + " WHERE a.id=?", row.id);
      if (meta) await this.file(meta);
      const value = { ...row, ...this.names.get(row.id) };
      this.names.clear();
      return value;
    }
    return row;
  }
}
