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
