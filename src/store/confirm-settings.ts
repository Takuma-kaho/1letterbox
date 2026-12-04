// The confirm_settings table: per agent and service, whether a code needs
// the user's approval. No row means "always".
// See docs/04_design/02_internal/01_data_structure.md「3-15. `confirm_settings`」
import { z } from "zod";
import { CONFIRM_MODES } from "../shared/codes";
import type { ConfirmMode } from "../shared/codes";
import { ServiceId, type AgentId } from "../shared/ids";
import type { Db } from "./db";

export function insertConfirmSetting(
  db: Db,
  row: { agent_id: AgentId; service_id: ServiceId; mode: ConfirmMode },
): void {
  db.run(
    "INSERT INTO confirm_settings (agent_id, service_id, mode) VALUES (?, ?, ?)",
    row.agent_id,
    row.service_id,
    row.mode,
  );
}

/** The mode for an agent and a service. With no row, it is "always". */
export function confirmModeOf(
  db: Db,
  agentId: AgentId,
  serviceId: ServiceId,
): ConfirmMode {
  return (
    db.first(
      z.object({ mode: z.enum(CONFIRM_MODES) }),
      "SELECT mode FROM confirm_settings WHERE agent_id = ? AND service_id = ?",
      agentId,
      serviceId,
    )?.mode ?? "always"
  );
}

export function hasConfirmSetting(
  db: Db,
  agentId: AgentId,
  serviceId: ServiceId,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      "SELECT 1 AS found FROM confirm_settings WHERE agent_id = ? AND service_id = ? LIMIT 1",
      agentId,
      serviceId,
    ) !== null
  );
}

export function deleteConfirmSetting(
  db: Db,
  agentId: AgentId,
  serviceId: ServiceId,
): void {
  db.run(
    "DELETE FROM confirm_settings WHERE agent_id = ? AND service_id = ?",
    agentId,
    serviceId,
  );
}

export function upsertConfirmSetting(
  db: Db,
  row: { agent_id: AgentId; service_id: ServiceId; mode: ConfirmMode },
): void {
  db.run(
    `INSERT INTO confirm_settings (agent_id, service_id, mode) VALUES (?, ?, ?)
      ON CONFLICT(agent_id, service_id) DO UPDATE SET mode = excluded.mode`,
    row.agent_id,
    row.service_id,
    row.mode,
  );
}

/**
 * Every service this agent uses (on non-deleted addresses) or already has a
 * confirm setting for, with "always" as the default when no row exists.
 */
export function listConfirmSettingsForAgent(
  db: Db,
  agentId: AgentId,
): { service_id: ServiceId; service: string; mode: ConfirmMode }[] {
  return db.all(
    z.object({
      service_id: ServiceId,
      service: z.string(),
      mode: z.enum(CONFIRM_MODES),
    }),
    `SELECT s.id AS service_id, s.name AS service, COALESCE(cs.mode, 'always') AS mode
      FROM services s
      LEFT JOIN confirm_settings cs ON cs.service_id = s.id AND cs.agent_id = ?
      WHERE cs.service_id IS NOT NULL OR s.id IN (
        SELECT DISTINCT l.service_id FROM ledger_entries l
        JOIN addresses a ON a.id = l.address_id
        WHERE l.agent_id = ? AND l.service_id IS NOT NULL AND a.status != 'deleted'
      )
      ORDER BY s.name, s.id`,
    agentId,
    agentId,
  );
}
