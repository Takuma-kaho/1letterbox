// The services table. Names are unique without regard to case.
// See docs/04_design/02_internal/01_data_structure.md「3-10. `services`」
import { z } from "zod";
import { ServiceId } from "../shared/ids";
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
