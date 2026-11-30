// The ledger_entries table: which agent used which address, for which service.
// See docs/04_design/02_internal/01_data_structure.md「3-12. `ledger_entries`」
import { z } from "zod";
import { LEDGER_SOURCES } from "../shared/codes";
import { AddressId, AgentId, LedgerEntryId, ServiceId } from "../shared/ids";
import type { Db } from "./db";

export const LedgerEntryRow = z.object({
  id: LedgerEntryId,
  agent_id: AgentId,
  address_id: AddressId,
  service_id: ServiceId.nullable(),
  source: z.enum(LEDGER_SOURCES),
  registered_at: z.number().int(),
});
export type LedgerEntryRow = z.infer<typeof LedgerEntryRow>;

export function insertLedgerEntry(db: Db, row: LedgerEntryRow): void {
  db.run(
    `INSERT INTO ledger_entries (id, agent_id, address_id, service_id, source, registered_at)
      VALUES (?, ?, ?, ?, ?, ?)`,
    row.id,
    row.agent_id,
    row.address_id,
    row.service_id,
    row.source,
    row.registered_at,
  );
}

export function listLedgerEntriesByAddress(
  db: Db,
  addressId: AddressId,
): LedgerEntryRow[] {
  return db.all(
    LedgerEntryRow,
    "SELECT * FROM ledger_entries WHERE address_id = ? ORDER BY registered_at, id",
    addressId,
  );
}
