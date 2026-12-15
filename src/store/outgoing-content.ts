// Private sent content exists in a single request's view. Bind the ciphertext
// to the owner, sending address, agent and message, including attachment IDs.
import { z } from "zod";
import type { Db, Row } from "./db";
import type { MailKeys } from "./mail-keys";
import {
  OutgoingMailId,
  OutgoingAttachmentId,
  type AgentId,
  type AddressId,
} from "../shared/ids";

const Header = z.object({
  to: z.array(z.string()),
  cc: z.array(z.string()),
  subject: z.string(),
});
const Detail = z.object({
  body: z.string(),
  files: z.array(
    z.object({ id: OutgoingAttachmentId, name: z.string(), type: z.string() }),
  ),
});
const Metadata = z.object({
  id: OutgoingMailId,
  agent_id: z.string(),
  from_address_id: z.string(),
  version: z.number(),
  header: z.instanceof(ArrayBuffer),
});
type Target = {
  id: OutgoingMailId;
  agent_id: AgentId;
  from_address_id: AddressId;
};
function context(row: {
  id: string;
  agent_id: string;
  from_address_id: string;
}) {
  return JSON.stringify([row.id, row.agent_id, row.from_address_id]);
}

export class OutgoingContent {
  readonly headers = new Map<string, z.infer<typeof Header>>();
  readonly details = new Map<string, z.infer<typeof Detail>>();
  constructor(private readonly keys: MailKeys) {}
  async prepare(
    target: Target,
    header: z.infer<typeof Header>,
    detail: z.infer<typeof Detail>,
  ) {
    const key = context(target);
    const [head, body] = await Promise.all([
      this.keys.seal("sent-header", key, JSON.stringify(header)),
      this.keys.seal("sent-detail", key, JSON.stringify(detail)),
    ]);
    const tags = await Promise.all(
      [...new Set([...header.to, ...header.cc])].map((email) =>
        this.keys.senderTag("sent-contact", email.toLowerCase()),
      ),
    );
    this.headers.set(target.id, header);
    this.details.set(target.id, detail);
    return (db: Db) => {
      db.run(
        "INSERT INTO outgoing_boxes VALUES(?,?,?,?)",
        target.id,
        this.keys.version,
        head,
        body,
      );
      for (const tag of tags)
        db.run("INSERT INTO outgoing_contacts VALUES(?,?)", tag, target.id);
    };
  }

  async replies(db: Db, from: string, since: number) {
    const tag = await this.keys.senderTag(
      "sent-contact",
      from.trim().toLowerCase(),
    );
    const rows = db.all(
      z.object({ id: OutgoingMailId, parent: z.string().nullable() }),
      `SELECT o.id,o.reply_to_mail_id parent FROM outgoing_contacts c JOIN outgoing_mails o ON o.id=c.id
    WHERE c.tag=? AND o.status='sent' AND o.sent_at>=?`,
      tag,
      since,
    );
    for (const row of rows) {
      await this.open(db, row.id, false);
      if (row.parent) await db.mail?.one(db, row.parent, true);
    }
  }

  async open(db: Db, id: string, detail = true) {
    const row = db.first(
      Metadata,
      `SELECT o.id,o.agent_id,o.from_address_id,b.version,b.header
FROM outgoing_mails o JOIN outgoing_boxes b ON b.id=o.id WHERE o.id=?`,
      id,
    );
    if (!row) return;
    const key = context(row);
    if (!this.headers.has(id))
      this.headers.set(
        id,
        Header.parse(
          JSON.parse(
            await this.keys.open(row.version, "sent-header", key, row.header),
          ),
        ),
      );
    if (!detail || this.details.has(id)) return;
    const box = db.first(
      z.object({ detail: z.instanceof(ArrayBuffer) }),
      "SELECT detail FROM outgoing_boxes WHERE id=?",
      id,
    );
    if (box)
      this.details.set(
        id,
        Detail.parse(
          JSON.parse(
            await this.keys.open(row.version, "sent-detail", key, box.detail),
          ),
        ),
      );
  }
  file(parent: string, id: string) {
    const file = this.details.get(parent)?.files.find((f) => f.id === id);
    if (!file) throw Error("Missing outgoing attachment metadata");
    return { name: file.name, type: file.type };
  }
  async exportRow(db: Db, table: string, row: Row) {
    const id = table === "outgoing_mails" ? row.id : row.outgoing_mail_id;
    if (typeof id !== "string" || typeof row.id !== "string")
      throw Error("Missing outgoing ID");
    await this.open(db, id);
    try {
      if (table === "outgoing_attachments")
        return { ...row, ...this.file(id, row.id) };
      const header = this.headers.get(id),
        detail = this.details.get(id);
      if (!header || !detail) throw Error("Missing sent content");
      return {
        ...row,
        to: JSON.stringify(header.to),
        cc: JSON.stringify(header.cc),
        subject: header.subject,
        body: detail.body,
      };
    } finally {
      this.headers.delete(id);
      this.details.delete(id);
    }
  }
}
