// The codes table: verification codes and login links taken out of mails,
// encrypted, until they are given or expire.
// See docs/04_design/02_internal/01_data_structure.md「3-21. `codes`」
import { z } from "zod";
import { CODE_KINDS, CODE_STATUSES } from "../shared/codes";
import { AddressId, CodeId, MailId, ServiceId } from "../shared/ids";
import type { Db } from "./db";

export const CodeRow = z.object({
  id: CodeId,
  mail_id: MailId,
  address_id: AddressId,
  service_id: ServiceId.nullable(),
  kind: z.enum(CODE_KINDS),
  /** Encrypted with encryptSecret, context "codes.value". */
  value: z.instanceof(ArrayBuffer),
  status: z.enum(CODE_STATUSES),
  received_at: z.number().int(),
  expires_at: z.number().int(),
});
export type CodeRow = z.infer<typeof CodeRow>;

export function insertCode(db: Db, row: CodeRow): void {
  db.run(
    `INSERT INTO codes (id, mail_id, address_id, service_id, kind, value, status, received_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.mail_id,
    row.address_id,
    row.service_id,
    row.kind,
    row.value,
    row.status,
    row.received_at,
    row.expires_at,
  );
}

export function listCodesByMail(db: Db, mailId: MailId): CodeRow[] {
  return db.all(
    CodeRow,
    "SELECT * FROM codes WHERE mail_id = ? ORDER BY id",
    mailId,
  );
}
