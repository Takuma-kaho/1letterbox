// The personal_senders table: which personal addresses an agent is allowed to
// send mail from. Managed by the user (stage 7), removable by the agent via
// change_permission, and listed in get_my_permissions.
// See docs/04_design/02_internal/01_data_structure.md「3-17. `personal_senders`」
import { z } from "zod";
import { AddressId, AgentId, PersonalSenderId } from "../shared/ids";
import type { Db } from "./db";

export const PersonalSenderRow = z.object({
  id: PersonalSenderId,
  agent_id: AgentId,
  address_id: AddressId,
  allowed_at: z.number().int(),
});
export type PersonalSenderRow = z.infer<typeof PersonalSenderRow>;

export const AllowedPersonalSender = z.object({
  address_id: AddressId,
  address: z.string(),
});
export type AllowedPersonalSender = z.infer<typeof AllowedPersonalSender>;

export function insertPersonalSender(db: Db, row: PersonalSenderRow): void {
  db.run(
    `INSERT INTO personal_senders (id, agent_id, address_id, allowed_at)
      VALUES (?, ?, ?, ?)`,
    row.id,
    row.agent_id,
    row.address_id,
    row.allowed_at,
  );
}

export function hasPersonalSender(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      `SELECT 1 AS found FROM personal_senders ps
        JOIN addresses a ON a.id = ps.address_id
        WHERE ps.agent_id = ? AND ps.address_id = ? AND a.status != 'deleted'
        LIMIT 1`,
      agentId,
      addressId,
    ) !== null
  );
}

export function deletePersonalSender(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): boolean {
  return (
    db.run(
      "DELETE FROM personal_senders WHERE agent_id = ? AND address_id = ?",
      agentId,
      addressId,
    ) > 0
  );
}

export function listPersonalSendersForAgent(
  db: Db,
  agentId: AgentId,
): AllowedPersonalSender[] {
  return db.all(
    AllowedPersonalSender,
    `SELECT a.id AS address_id, a.address
      FROM personal_senders ps
      JOIN addresses a ON a.id = ps.address_id
      WHERE ps.agent_id = ? AND a.status != 'deleted'
      ORDER BY a.address, a.id`,
    agentId,
  );
}

/**
 * Stop one agent from sending from a personal address, and drop its send
 * rules for that address, so allowing it again starts with no range.
 */
export function stopPersonalSender(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): boolean {
  db.run(
    `DELETE FROM send_rules
      WHERE agent_id = ? AND scope = 'personal' AND address_id = ?`,
    agentId,
    addressId,
  );
  return deletePersonalSender(db, agentId, addressId);
}

/** Stop every agent from sending from a personal address. */
export function deletePersonalSendersByAddress(
  db: Db,
  addressId: AddressId,
): void {
  db.run("DELETE FROM personal_senders WHERE address_id = ?", addressId);
}
