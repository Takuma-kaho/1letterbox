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

export function findCode(db: Db, id: CodeId): CodeRow | null {
  return db.first(CodeRow, "SELECT * FROM codes WHERE id = ?", id);
}

export const GivableCodeRow = CodeRow.extend({
  /** From the mail: who sent it, whether that was verified, and whether it has risk labels. */
  from_address: z.string(),
  sender_verified: z.number().transform((flag) => flag === 1),
  has_risk: z.number().transform((flag) => flag === 1),
});
export type GivableCodeRow = z.output<typeof GivableCodeRow>;

/**
 * Codes not given yet at these addresses, that arrived at or after `since`
 * and have not expired at `now`, with their mail's sender. Newest first, and
 * a code before a link of the same mail. Expiry is decided here by time, so a
 * code past its limit is never given even before it is cleaned up.
 */
export function listGivableCodes(
  db: Db,
  addressIds: readonly AddressId[],
  since: number,
  now: number,
): GivableCodeRow[] {
  if (addressIds.length === 0) return [];
  const marks = addressIds.map(() => "?").join(", ");
  return db
    .all(
      GivableCodeRow,
      `SELECT c.*, m.from_address, m.sender_verified, (m.risk IS NOT NULL) AS has_risk FROM codes c JOIN mails m ON m.id = c.mail_id
      WHERE c.address_id IN (${marks}) AND c.status = 'pending' AND c.received_at >= ? AND c.expires_at > ?
      ORDER BY c.received_at DESC, c.mail_id DESC, CASE c.kind WHEN 'code' THEN 0 ELSE 1 END, c.id`,
      ...addressIds,
      since,
      now,
    )
    .flatMap((row) => withSender(db, row) ?? []);
}

function withSender(db: Db, row: GivableCodeRow | null) {
  if (!row || !db.mail) return row;
  const from_address = db.mail.senders.get(row.mail_id);
  return from_address === undefined ? null : { ...row, from_address };
}

/**
 * A code not given yet, with its mail's sender and whether it was verified.
 * A code marked expired is left out, as listGivableCodes does; the time limit
 * is checked by the caller, which knows which limit applies.
 */
export function findGivableCode(db: Db, id: CodeId): GivableCodeRow | null {
  return withSender(
    db,
    db.first(
      GivableCodeRow,
      `SELECT c.*, m.from_address, m.sender_verified, (m.risk IS NOT NULL) AS has_risk FROM codes c JOIN mails m ON m.id = c.mail_id
      WHERE c.id = ? AND c.status = 'pending'`,
      id,
    ),
  );
}

/** Set when a code expires. */
export function setCodeExpiry(db: Db, id: CodeId, expiresAt: number): void {
  db.run("UPDATE codes SET expires_at = ? WHERE id = ?", expiresAt, id);
}

/** Delete a code, once given or rejected. Returns whether it was there. */
export function deleteCode(db: Db, id: CodeId): boolean {
  return db.run("DELETE FROM codes WHERE id = ?", id) > 0;
}

/** Delete every code taken from a mail. */
export function deleteCodesOfMail(db: Db, mailId: MailId): void {
  db.run("DELETE FROM codes WHERE mail_id = ?", mailId);
}

/** Delete every code belonging to an address (e.g. when the address is deleted). */
export function deleteCodesByAddress(db: Db, addressId: AddressId): void {
  db.run("DELETE FROM codes WHERE address_id = ?", addressId);
}

/** Link pending unattributed codes from this sender domain at this address to the service. */
export function assignServiceToPendingCodes(
  db: Db,
  addressId: AddressId,
  domain: string,
  serviceId: ServiceId,
): void {
  if (db.mail) {
    for (const [id, from] of db.mail.senders) {
      const sender = from.slice(from.lastIndexOf("@") + 1).toLowerCase();
      if (sender === domain || sender.endsWith("." + domain))
        db.run(
          "UPDATE codes SET service_id=? WHERE address_id=? AND mail_id=? AND status='pending' AND service_id IS NULL",
          serviceId,
          addressId,
          id,
        );
    }
    return;
  }
  db.run(
    `UPDATE codes SET service_id = ?
      WHERE address_id = ? AND status = 'pending' AND service_id IS NULL
        AND mail_id IN (
          SELECT id FROM mails WHERE address_id = ?
            AND (substr(from_address, instr(from_address, '@') + 1) = ?
              OR substr(from_address, -length(?) - 1) = '.' || ?)
        )`,
    serviceId,
    addressId,
    addressId,
    domain,
    domain,
    domain,
  );
}

/** Delete codes past their limit at `now`. Returns how many were deleted. */
export function deleteExpiredCodes(db: Db, now: number): number {
  return db.run("DELETE FROM codes WHERE expires_at <= ?", now);
}

/** A hosted code belongs to one specific receipt and address. */
export function codeContext(
  mail: MailId,
  address: AddressId,
  kind: CodeRow["kind"],
) {
  return JSON.stringify(["codes.value", mail, address, kind]);
}
