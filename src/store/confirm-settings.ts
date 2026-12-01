// The confirm_settings table: per agent and service, whether a code needs
// the user's approval. No row means "always".
// See docs/04_design/02_internal/01_data_structure.md「3-15. `confirm_settings`」
import { z } from "zod";
import { CONFIRM_MODES } from "../shared/codes";
import type { ConfirmMode } from "../shared/codes";
import type { AgentId, ServiceId } from "../shared/ids";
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
