// The sender_kinds table: the kind the user set for mail from one sender.
// See docs/04_design/02_internal/01_data_structure.md「3-18. `sender_kinds`」
import { z } from "zod";
import { MAIL_KINDS, type MailKind } from "../shared/codes";
import { SenderKindId, newId, type MailId } from "../shared/ids";
import type { SealedSender } from "./sender-secrets";
import type { Db } from "./db";

/** The kind set for a sender address (lower case), or null. */
export function findSenderKind(db: Db, sender: string): MailKind | null {
  return (
    db.first(
      z.object({ kind: z.enum(MAIL_KINDS) }),
      "SELECT kind FROM sender_kinds WHERE sender = ?",
      sender,
    )?.kind ?? null
  );
}

export function upsertSenderKind(db: Db, sender: string, kind: MailKind): void {
  db.run(
    `INSERT INTO sender_kinds (id, sender, kind) VALUES (?, ?, ?)
      ON CONFLICT(sender) DO UPDATE SET kind = excluded.kind`,
    newId(SenderKindId),
    sender,
    kind,
  );
}

export function deleteSenderKind(db: Db, sender: string): void {
  db.run("DELETE FROM sender_kinds WHERE sender = ?", sender);
}

/** Update the rule and the selected messages in the operation transaction. */
export function setHostedSenderKind(
  db: Db,
  rule: SealedSender,
  kind: MailKind | null,
  ids: readonly MailId[],
) {
  if (kind === null) {
    deleteSenderKind(db, rule.tag);
    return;
  }
  upsertSenderKind(db, rule.tag, kind);
  db.run(
    "INSERT OR REPLACE INTO sender_kind_boxes(tag,version,box) VALUES(?,?,?)",
    rule.tag,
    rule.version,
    rule.box,
  );
  db.run(
    "UPDATE mails SET kind=? WHERE id IN (SELECT value FROM json_each(?))",
    kind,
    JSON.stringify(ids),
  );
}
