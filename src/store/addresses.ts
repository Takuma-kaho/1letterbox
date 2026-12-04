// The addresses table: dedicated addresses and personal addresses, and the
// retired_addresses table: hashes of deleted dedicated addresses, which are
// never issued again.
// See docs/04_design/02_internal/01_data_structure.md「3-8. `addresses`」 and
// 「3-9. `retired_addresses`」
import { z } from "zod";
import { ADDRESS_KINDS, ADDRESS_STATUSES, PAUSED_BY } from "../shared/codes";
import type { PausedBy } from "../shared/codes";
import { AddressId, AgentId, MailConnectionId } from "../shared/ids";
import type { Db } from "./db";

export const AddressRow = z.object({
  id: AddressId,
  address: z.string(),
  kind: z.enum(ADDRESS_KINDS),
  status: z.enum(ADDRESS_STATUSES),
  paused_at: z.number().int().nullable(),
  paused_by: z.enum(PAUSED_BY).nullable(),
  deleted_at: z.number().int().nullable(),
  mail_connection_id: MailConnectionId.nullable(),
  created_at: z.number().int(),
});
export type AddressRow = z.infer<typeof AddressRow>;

export function insertAddress(db: Db, row: AddressRow): void {
  db.run(
    `INSERT INTO addresses (id, address, kind, status, paused_at, paused_by, deleted_at,
      mail_connection_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.address,
    row.kind,
    row.status,
    row.paused_at,
    row.paused_by,
    row.deleted_at,
    row.mail_connection_id,
    row.created_at,
  );
}

/** The row of an address, in any state. Addresses are stored in lower case. */
export function findAddressByAddress(
  db: Db,
  address: string,
): AddressRow | null {
  return db.first(
    AddressRow,
    "SELECT * FROM addresses WHERE address = ?",
    address,
  );
}

/** Whether an address is in the table, in any state. Addresses are stored in lower case. */
export function addressExists(db: Db, address: string): boolean {
  return (
    db.first(
      z.object({ id: AddressId }),
      "SELECT id FROM addresses WHERE address = ?",
      address,
    ) !== null
  );
}

/** Whether an address with this hash was deleted before. */
export function isRetiredAddress(db: Db, addressHash: string): boolean {
  return (
    db.first(
      z.object({ address_hash: z.string() }),
      "SELECT address_hash FROM retired_addresses WHERE address_hash = ?",
      addressHash,
    ) !== null
  );
}

/** How many dedicated addresses an agent owns that are not deleted. The owner is the agent of the issued ledger row. */
export function countOwnedAddresses(db: Db, agentId: AgentId): number {
  const row = db.first(
    z.object({ n: z.number().int() }),
    `SELECT COUNT(*) AS n FROM ledger_entries l JOIN addresses a ON a.id = l.address_id
      WHERE l.agent_id = ? AND l.source = 'issued' AND a.status != 'deleted'`,
    agentId,
  );
  return row?.n ?? 0;
}

/** The address row, in any state. */
export function findAddress(db: Db, id: AddressId): AddressRow | null {
  return db.first(AddressRow, "SELECT * FROM addresses WHERE id = ?", id);
}

/** Whether the agent owns the address: it has the issued ledger row. */
export function isAddressOwner(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      "SELECT 1 AS found FROM ledger_entries WHERE agent_id = ? AND address_id = ? AND source = 'issued'",
      agentId,
      addressId,
    ) !== null
  );
}

/** Pause an active address. A paused address keeps who paused it first. Returns whether it changed. */
export function pauseAddress(
  db: Db,
  id: AddressId,
  by: PausedBy,
  at: number,
): boolean {
  return (
    db.run(
      "UPDATE addresses SET status = 'paused', paused_at = ?, paused_by = ? WHERE id = ? AND status = 'active'",
      at,
      by,
      id,
    ) > 0
  );
}

/** Resume a paused address. Returns whether it changed. */
export function resumeAddress(db: Db, id: AddressId): boolean {
  return (
    db.run(
      "UPDATE addresses SET status = 'active', paused_at = NULL, paused_by = NULL WHERE id = ? AND status = 'paused'",
      id,
    ) > 0
  );
}

/** Non-deleted personal addresses, so newly registered agents receive connected read rules. */
export function listPersonalAddressIds(db: Db): AddressId[] {
  return db
    .all(
      z.object({ id: AddressId }),
      "SELECT id FROM addresses WHERE kind = 'personal' AND status != 'deleted' ORDER BY id",
    )
    .map((row) => row.id);
}

/** Every non-deleted address, newest first. */
export function listNonDeletedAddresses(db: Db): AddressRow[] {
  return db.all(
    AddressRow,
    "SELECT * FROM addresses WHERE status != 'deleted' ORDER BY created_at DESC, id DESC",
  );
}

/** Non-deleted addresses owned by or shared with one agent, newest first. */
export function listAddressesForAgent(db: Db, agentId: AgentId): AddressRow[] {
  return db.all(
    AddressRow,
    `SELECT * FROM addresses
      WHERE status != 'deleted' AND (
        id IN (SELECT address_id FROM ledger_entries WHERE agent_id = ? AND source = 'issued')
        OR id IN (
          SELECT address_id FROM view_rules
          WHERE agent_id = ? AND origin = 'shared' AND address_id IS NOT NULL
        )
      )
      ORDER BY created_at DESC, id DESC`,
    agentId,
    agentId,
  );
}

/** The owner agent of a dedicated address (the agent on its issued ledger row), or null. */
export function findAddressOwner(db: Db, addressId: AddressId): AgentId | null {
  return (
    db.first(
      z.object({ agent_id: AgentId }),
      "SELECT agent_id FROM ledger_entries WHERE address_id = ? AND source = 'issued'",
      addressId,
    )?.agent_id ?? null
  );
}

export function insertRetiredAddress(
  db: Db,
  addressHash: string,
  at: number,
): void {
  db.run(
    "INSERT OR IGNORE INTO retired_addresses (address_hash, retired_at) VALUES (?, ?)",
    addressHash,
    at,
  );
}

export function markAddressDeleted(db: Db, id: AddressId, at: number): boolean {
  return (
    db.run(
      "UPDATE addresses SET status = 'deleted', deleted_at = ? WHERE id = ? AND status != 'deleted'",
      at,
      id,
    ) > 0
  );
}
