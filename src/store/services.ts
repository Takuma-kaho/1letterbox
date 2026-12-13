// The services table. Names are unique without regard to case.
// See docs/04_design/02_internal/01_data_structure.md「3-10. `services`」
import { z } from "zod";
import { ServiceId, type AddressId, type AgentId } from "../shared/ids";
import type { Db } from "./db";

export const ServiceRow = z.object({
  id: ServiceId,
  name: z.string(),
  created_at: z.number().int(),
});
export type ServiceRow = z.infer<typeof ServiceRow>;

export function insertService(db: Db, row: ServiceRow): void {
  db.run(
    "INSERT INTO services (id, name, created_at) VALUES (?, ?, ?)",
    row.id,
    row.name,
    row.created_at,
  );
}

/** The service with this name, compared without regard to case. */
export function findServiceByName(db: Db, name: string): ServiceRow | null {
  return db.first(ServiceRow, "SELECT * FROM services WHERE name = ?", name);
}

/**
 * The service whose sender domains include this domain or a parent of it.
 * The longest (most specific) domain wins.
 */
export function findServiceIdByDomain(
  db: Db,
  domain: string,
): ServiceId | null {
  return (
    db.first(
      z.object({ service_id: ServiceId }),
      `SELECT service_id FROM service_domains
        WHERE domain = ? OR substr(?, -length(domain) - 1) = '.' || domain
        ORDER BY length(domain) DESC LIMIT 1`,
      domain,
      domain,
    )?.service_id ?? null
  );
}

/**
 * Among the services one agent registered at one address, the one whose
 * sender domains include this domain or a parent of it. The longest domain
 * wins. Two services may share a domain, so the agent's own ledger decides
 * which one a code is for, before the first match over all services.
 */
export function findAgentServiceIdByDomain(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
  domain: string,
): ServiceId | null {
  return (
    db.first(
      z.object({ service_id: ServiceId }),
      `SELECT d.service_id FROM service_domains d
        JOIN ledger_entries l ON l.service_id = d.service_id
        WHERE l.agent_id = ? AND l.address_id = ?
          AND (d.domain = ? OR substr(?, -length(d.domain) - 1) = '.' || d.domain)
        ORDER BY length(d.domain) DESC, d.service_id LIMIT 1`,
      agentId,
      addressId,
      domain,
      domain,
    )?.service_id ?? null
  );
}

/** Every service with its sender domains. */
export function listServicesWithDomains(
  db: Db,
): { name: string; domains: string[] }[] {
  const rows = db.all(
    z.object({ name: z.string(), domain: z.string().nullable() }),
    `SELECT s.name, d.domain FROM services s
      LEFT JOIN service_domains d ON d.service_id = s.id ORDER BY s.name, d.domain`,
  );
  const byName = new Map<string, string[]>();
  for (const row of rows) {
    const domains = byName.get(row.name) ?? [];
    if (row.domain !== null) domains.push(row.domain);
    byName.set(row.name, domains);
  }
  return [...byName].map(([name, domains]) => ({ name, domains }));
}

/** The sender domains of a service. */
export function listServiceDomains(db: Db, serviceId: ServiceId): string[] {
  return db
    .all(
      z.object({ domain: z.string() }),
      "SELECT domain FROM service_domains WHERE service_id = ? ORDER BY domain",
      serviceId,
    )
    .map((row) => row.domain);
}

export function insertServiceDomain(
  db: Db,
  row: { service_id: ServiceId; domain: string; added_at: number },
): void {
  db.run(
    "INSERT OR IGNORE INTO service_domains (service_id, domain, added_at) VALUES (?, ?, ?)",
    row.service_id,
    row.domain,
    row.added_at,
  );
}

/**
 * Whether an agent other than this one relies on the service: in its
 * ledger, its view rules, or its confirm settings. Its sender domains then
 * matter to that agent too.
 */
export function isServiceUsedByOthers(
  db: Db,
  serviceId: ServiceId,
  agentId: AgentId,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      `SELECT 1 AS found WHERE
        EXISTS (SELECT 1 FROM ledger_entries WHERE service_id = ? AND agent_id != ?)
        OR EXISTS (SELECT 1 FROM view_rules WHERE service_id = ? AND agent_id != ?)
        OR EXISTS (SELECT 1 FROM confirm_settings WHERE service_id = ? AND agent_id != ?)`,
      serviceId,
      agentId,
      serviceId,
      agentId,
      serviceId,
      agentId,
    ) !== null
  );
}

/**
 * Delete a service and its sender domains when nothing points at it any
 * more. Returns whether it was deleted.
 */
export function deleteServiceIfUnused(db: Db, serviceId: ServiceId): boolean {
  const used = db.first(
    z.object({ found: z.literal(1) }),
    `SELECT 1 AS found WHERE
      EXISTS (SELECT 1 FROM ledger_entries WHERE service_id = ?)
      OR EXISTS (SELECT 1 FROM view_rules WHERE service_id = ?)
      OR EXISTS (SELECT 1 FROM confirm_settings WHERE service_id = ?)
      OR EXISTS (SELECT 1 FROM codes WHERE service_id = ?)`,
    serviceId,
    serviceId,
    serviceId,
    serviceId,
  );
  if (used !== null) return false;
  db.run("DELETE FROM service_domains WHERE service_id = ?", serviceId);
  return db.run("DELETE FROM services WHERE id = ?", serviceId) > 0;
}

/**
 * Whether a domain overlaps a sender domain of another service: the same
 * domain, a parent of it, or a subdomain of it. Codes from overlapping
 * domains could then be counted as either service's.
 */
export function overlapsOtherService(
  db: Db,
  domain: string,
  serviceId: ServiceId | null,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      `SELECT 1 AS found FROM service_domains
        WHERE (? IS NULL OR service_id != ?)
          AND (domain = ? OR substr(?, -length(domain) - 1) = '.' || domain
            OR substr(domain, -length(?) - 1) = '.' || ?)
        LIMIT 1`,
      serviceId,
      serviceId,
      domain,
      domain,
      domain,
      domain,
    ) !== null
  );
}

export function findService(db: Db, id: ServiceId): ServiceRow | null {
  return db.first(ServiceRow, "SELECT * FROM services WHERE id = ?", id);
}

export function renameService(db: Db, id: ServiceId, name: string): boolean {
  return db.run("UPDATE services SET name = ? WHERE id = ?", name, id) > 0;
}

/** Replace the sender domains of a service with the given deduplicated list. */
export function replaceServiceDomains(
  db: Db,
  serviceId: ServiceId,
  domains: readonly string[],
  now: number,
): void {
  const existing = listServiceDomains(db, serviceId);
  const nextSet = new Set(domains);
  for (const domain of existing) {
    if (!nextSet.has(domain)) {
      db.run(
        "DELETE FROM service_domains WHERE service_id = ? AND domain = ?",
        serviceId,
        domain,
      );
    }
  }
  for (const domain of nextSet) {
    insertServiceDomain(db, { service_id: serviceId, domain, added_at: now });
  }
}
