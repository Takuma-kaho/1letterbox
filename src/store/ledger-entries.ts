// The ledger_entries table: which agent used which address, for which service.
// See docs/04_design/02_internal/01_data_structure.md「3-12. `ledger_entries`」
import { z } from "zod";
import {
  ADDRESS_KINDS,
  ADDRESS_STATUSES,
  LEDGER_SOURCES,
} from "../shared/codes";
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

export function findLedgerEntry(
  db: Db,
  id: LedgerEntryId,
): LedgerEntryRow | null {
  return db.first(
    LedgerEntryRow,
    "SELECT * FROM ledger_entries WHERE id = ?",
    id,
  );
}

/** The agent's row for this address and service, if there is one. */
export function findLedgerEntryFor(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
  serviceId: ServiceId,
): LedgerEntryRow | null {
  return db.first(
    LedgerEntryRow,
    "SELECT * FROM ledger_entries WHERE agent_id = ? AND address_id = ? AND service_id = ?",
    agentId,
    addressId,
    serviceId,
  );
}

export function deleteLedgerEntry(db: Db, id: LedgerEntryId): void {
  db.run("DELETE FROM ledger_entries WHERE id = ?", id);
}

export function deleteLedgerEntriesByAddress(
  db: Db,
  addressId: AddressId,
): void {
  db.run("DELETE FROM ledger_entries WHERE address_id = ?", addressId);
}

export function updateLedgerEntryAgent(
  db: Db,
  id: LedgerEntryId,
  agentId: AgentId,
): void {
  db.run("UPDATE ledger_entries SET agent_id = ? WHERE id = ?", agentId, id);
}

export function updateLedgerEntryService(
  db: Db,
  id: LedgerEntryId,
  serviceId: ServiceId | null,
): void {
  db.run(
    "UPDATE ledger_entries SET service_id = ? WHERE id = ?",
    serviceId,
    id,
  );
}

export function findIssuedLedgerEntry(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): LedgerEntryRow | null {
  return db.first(
    LedgerEntryRow,
    "SELECT * FROM ledger_entries WHERE agent_id = ? AND address_id = ? AND source = 'issued'",
    agentId,
    addressId,
  );
}

/** Whether the agent still has the service in its ledger, at any address. */
export function agentUsesService(
  db: Db,
  agentId: AgentId,
  serviceId: ServiceId,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      "SELECT 1 AS found FROM ledger_entries WHERE agent_id = ? AND service_id = ? LIMIT 1",
      agentId,
      serviceId,
    ) !== null
  );
}

export const LedgerListRow = z.object({
  id: LedgerEntryId,
  service: z.string().nullable(),
  address_id: AddressId,
  address: z.string(),
  kind: z.enum(ADDRESS_KINDS),
  status: z.enum(ADDRESS_STATUSES),
  registered_at: z.number().int(),
  is_own: z.number().int(),
});
export type LedgerListRow = z.infer<typeof LedgerListRow>;

/**
 * What an agent sees in the ledger: its own rows, and the rows of addresses
 * shared with it. Deleted addresses are left out.
 */
export function listLedgerForAgent(db: Db, agentId: AgentId): LedgerListRow[] {
  return db.all(
    LedgerListRow,
    `SELECT l.id, s.name AS service, l.address_id, a.address, a.kind, a.status,
        l.registered_at, CASE WHEN l.agent_id = ? THEN 1 ELSE 0 END AS is_own
      FROM ledger_entries l
      JOIN addresses a ON a.id = l.address_id
      LEFT JOIN services s ON s.id = l.service_id
      WHERE a.status != 'deleted' AND (
        l.agent_id = ?
        OR l.address_id IN (
          SELECT address_id FROM view_rules
          WHERE agent_id = ? AND origin = 'shared' AND address_id IS NOT NULL))
      ORDER BY l.registered_at, l.id`,
    agentId,
    agentId,
    agentId,
  );
}

/**
 * Addresses where the agent may look for a service's codes: those it
 * registered the service with, and shared addresses whose owner did.
 * Deleted addresses are left out.
 */
export function listAddressesForService(
  db: Db,
  agentId: AgentId,
  serviceId: ServiceId,
): AddressId[] {
  return db
    .all(
      z.object({ address_id: AddressId }),
      `SELECT DISTINCT l.address_id FROM ledger_entries l JOIN addresses a ON a.id = l.address_id
        WHERE l.service_id = ? AND a.status != 'deleted' AND (
          l.agent_id = ?
          OR l.address_id IN (
            SELECT address_id FROM view_rules
            WHERE agent_id = ? AND origin = 'shared' AND address_id IS NOT NULL))
        ORDER BY l.address_id`,
      serviceId,
      agentId,
      agentId,
    )
    .map((row) => row.address_id);
}

/** The services the agent registered at one address. */
export function listAgentServicesAt(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): ServiceId[] {
  return db
    .all(
      z.object({ service_id: ServiceId }),
      `SELECT DISTINCT service_id FROM ledger_entries
        WHERE agent_id = ? AND address_id = ? AND service_id IS NOT NULL`,
      agentId,
      addressId,
    )
    .map((row) => row.service_id);
}
