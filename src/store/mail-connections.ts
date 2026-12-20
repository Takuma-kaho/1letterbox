// The mail_connections table: personal mailboxes connected by forwarding, and
// how mail is sent from them.
// See docs/04_design/02_internal/01_data_structure.md「3-13. `mail_connections`」
import { z } from "zod";
import {
  MAIL_CONNECTION_STATUSES,
  MAIL_SERVICES,
  SEND_STATUSES,
} from "../shared/codes";
import { AddressId, MailConnectionId } from "../shared/ids";
import type { Db } from "./db";

const Blob = z.instanceof(ArrayBuffer);

export const MailConnectionRow = z.object({
  id: MailConnectionId,
  address_id: AddressId,
  mail_service: z.enum(MAIL_SERVICES),
  forward_address: z.string(),
  confirm_code: Blob.nullable(),
  status: z.enum(MAIL_CONNECTION_STATUSES),
  last_received_at: z.number().int().nullable(),
  send_method: z.literal("gmail_api").nullable(),
  send_secret: Blob.nullable(),
  send_account: z.string().nullable(),
  send_status: z.enum(SEND_STATUSES),
  created_at: z.number().int(),
});
export type MailConnectionRow = z.infer<typeof MailConnectionRow>;

/** A connection with its personal address, for the screen. */
export const MailConnectionWithAddress = MailConnectionRow.extend({
  address: z.string(),
});
export type MailConnectionWithAddress = z.infer<
  typeof MailConnectionWithAddress
>;

export function insertMailConnection(db: Db, row: MailConnectionRow): void {
  db.run(
    `INSERT INTO mail_connections (id, address_id, mail_service, forward_address, confirm_code,
      status, last_received_at, send_method, send_secret, send_account, send_status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.address_id,
    row.mail_service,
    row.forward_address,
    row.confirm_code,
    row.status,
    row.last_received_at,
    row.send_method,
    row.send_secret,
    row.send_account,
    row.send_status,
    row.created_at,
  );
}

export function findMailConnection(
  db: Db,
  id: MailConnectionId,
): MailConnectionRow | null {
  return db.first(
    MailConnectionRow,
    "SELECT * FROM mail_connections WHERE id = ?",
    id,
  );
}

/** The connection of a personal address. Each personal address has at most one. */
export function findMailConnectionByAddress(
  db: Db,
  addressId: AddressId,
): MailConnectionRow | null {
  return db.first(
    MailConnectionRow,
    "SELECT * FROM mail_connections WHERE address_id = ?",
    addressId,
  );
}

/** The connection a forward address belongs to. Forward addresses are stored in lower case. */
export function findMailConnectionByForwardAddress(
  db: Db,
  forwardAddress: string,
): MailConnectionRow | null {
  return db.first(
    MailConnectionRow,
    "SELECT * FROM mail_connections WHERE forward_address = ?",
    forwardAddress,
  );
}

/** Agents with explicit read or send access to each connected mailbox. */
export function listConnectionAgents(db: Db) {
  const names = new Map<AddressId, string[]>();
  const rows = db.all(
    z.object({ address_id: AddressId, name: z.string() }),
    `SELECT c.address_id, a.name FROM mail_connections c
    JOIN (SELECT address_id, agent_id FROM view_rules WHERE address_id IS NOT NULL
          UNION SELECT address_id, agent_id FROM personal_senders) p ON p.address_id=c.address_id
    JOIN agents a ON a.id=p.agent_id
    WHERE a.status!='revoked' AND c.status!='disconnected' ORDER BY a.name,a.id`,
  );
  for (const { address_id, name } of rows) {
    const list = names.get(address_id) ?? [];
    list.push(name);
    names.set(address_id, list);
  }
  return names;
}

/** Every connection with its personal address, oldest first. */
export function listMailConnections(db: Db): MailConnectionWithAddress[] {
  return db.all(
    MailConnectionWithAddress,
    `SELECT c.*, a.address FROM mail_connections c
      JOIN addresses a ON a.id = c.address_id
      ORDER BY c.created_at, c.id`,
  );
}

/**
 * Give the connection a new forward address and wait for the mail service to
 * confirm it again. A code from before is dropped.
 */
export function restartMailConnection(
  db: Db,
  id: MailConnectionId,
  forwardAddress: string,
): void {
  db.run(
    `UPDATE mail_connections SET forward_address = ?, status = 'waiting_confirm',
      confirm_code = NULL WHERE id = ?`,
    forwardAddress,
    id,
  );
}

/** Stop taking mail from the connection and forget how to send from it. */
export function disconnectMailConnection(db: Db, id: MailConnectionId): void {
  db.run(
    `UPDATE mail_connections SET status = 'disconnected', confirm_code = NULL,
      send_method = NULL, send_secret = NULL, send_account = NULL,
      send_status = 'not_connected' WHERE id = ?`,
    id,
  );
}

/** Keep the encrypted confirmation code, only while the connection waits for it. */
export function saveConfirmCode(
  db: Db,
  id: MailConnectionId,
  sealed: ArrayBuffer,
): void {
  db.run(
    "UPDATE mail_connections SET confirm_code = ? WHERE id = ? AND status = 'waiting_confirm'",
    sealed,
    id,
  );
}

/**
 * Note that forwarded mail came through. A connection that waited for
 * confirmation is connected from now on and its code is dropped. A
 * disconnected connection is left as it is.
 */
export function markConnectionReceived(
  db: Db,
  id: MailConnectionId,
  at: number,
): void {
  db.run(
    `UPDATE mail_connections SET last_received_at = ?, status = 'connected', confirm_code = NULL
      WHERE id = ? AND status != 'disconnected'`,
    at,
    id,
  );
}

/** The connection of every personal address that is not deleted. */
export function listPersonalConnections(
  db: Db,
): { address_id: AddressId; connection_id: MailConnectionId }[] {
  return db.all(
    z.object({ address_id: AddressId, connection_id: MailConnectionId }),
    `SELECT a.id AS address_id, c.id AS connection_id FROM addresses a
      JOIN mail_connections c ON c.address_id = a.id
      WHERE a.kind = 'personal' AND a.status != 'deleted'
      ORDER BY a.id`,
  );
}

/** Send from the connection through the Gmail API with this refresh token. */
export function connectSending(
  db: Db,
  id: MailConnectionId,
  sending: { account: string; secret: ArrayBuffer },
): void {
  db.run(
    `UPDATE mail_connections SET send_method = 'gmail_api', send_secret = ?,
      send_account = ?, send_status = 'connected' WHERE id = ?`,
    sending.secret,
    sending.account,
    id,
  );
}

/** Forget how to send from the connection. */
export function disconnectSending(db: Db, id: MailConnectionId): void {
  db.run(
    `UPDATE mail_connections SET send_method = NULL, send_secret = NULL,
      send_account = NULL, send_status = 'not_connected' WHERE id = ?`,
    id,
  );
}

/**
 * Mark sending as cut off, when the mail service no longer takes the key. The
 * key is kept: the user reconnects, which replaces it.
 */
export function expireSending(db: Db, id: MailConnectionId): boolean {
  return (
    db.run(
      `UPDATE mail_connections SET send_status = 'expired'
      WHERE id = ? AND send_status = 'connected'`,
      id,
    ) > 0
  );
}
