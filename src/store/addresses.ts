// The addresses table: dedicated addresses and personal addresses, and the
// retired_addresses table: hashes of deleted dedicated addresses, which are
// never issued again.
// See docs/04_design/02_internal/01_data_structure.md「3-8. `addresses`」 and
// 「3-9. `retired_addresses`」
import { z } from "zod";
import { ADDRESS_KINDS, ADDRESS_STATUSES, PAUSED_BY } from "../shared/codes";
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
