// The view_rules table: which mail each agent may read. A rule matches a mail
// when every condition that is set matches.
// See docs/04_design/02_internal/01_data_structure.md「3-14. `view_rules`」
import { z } from "zod";
import { MAIL_KINDS, VIEW_RULE_ORIGINS } from "../shared/codes";
import { AddressId, AgentId, ServiceId, ViewRuleId } from "../shared/ids";
import type { Db } from "./db";

export const ViewRuleRow = z.object({
  id: ViewRuleId,
  agent_id: AgentId,
  address_id: AddressId.nullable(),
  sender: z.string().nullable(),
  service_id: ServiceId.nullable(),
  mail_kind: z.enum(MAIL_KINDS).nullable(),
  origin: z.enum(VIEW_RULE_ORIGINS),
  origin_id: z.string().nullable(),
  created_at: z.number().int(),
});
export type ViewRuleRow = z.infer<typeof ViewRuleRow>;

export function insertViewRule(db: Db, row: ViewRuleRow): void {
  db.run(
    `INSERT INTO view_rules (id, agent_id, address_id, sender, service_id, mail_kind, origin,
      origin_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.agent_id,
    row.address_id,
    row.sender,
    row.service_id,
    row.mail_kind,
    row.origin,
    row.origin_id,
    row.created_at,
  );
}

export function listViewRulesByAgent(db: Db, agentId: AgentId): ViewRuleRow[] {
  return db.all(
    ViewRuleRow,
    "SELECT * FROM view_rules WHERE agent_id = ? ORDER BY created_at, id",
    agentId,
  );
}

export function findViewRule(
  db: Db,
  agentId: AgentId,
  ruleId: ViewRuleId,
): ViewRuleRow | null {
  return db.first(
    ViewRuleRow,
    "SELECT * FROM view_rules WHERE id = ? AND agent_id = ?",
    ruleId,
    agentId,
  );
}

export function deleteViewRule(
  db: Db,
  agentId: AgentId,
  ruleId: ViewRuleId,
): boolean {
  return (
    db.run(
      "DELETE FROM view_rules WHERE id = ? AND agent_id = ?",
      ruleId,
      agentId,
    ) > 0
  );
}

/** Agents (not revoked) that currently have a shared read rule for this address. */
export function listSharedAgentsForAddress(
  db: Db,
  addressId: AddressId,
): { agent_id: AgentId; name: string }[] {
  return db.all(
    z.object({ agent_id: AgentId, name: z.string() }),
    `SELECT DISTINCT a.id AS agent_id, a.name
      FROM view_rules vr
      JOIN agents a ON a.id = vr.agent_id
      WHERE vr.address_id = ? AND vr.origin = 'shared' AND a.status != 'revoked'
      ORDER BY a.name, a.id`,
    addressId,
  );
}

/**
 * Whether one of the agent's view rules names the address or the service,
 * whoever made it (the user, a share, or the agent).
 */
export function hasViewRuleNaming(
  db: Db,
  agentId: AgentId,
  column: "address_id" | "service_id",
  id: string,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      `SELECT 1 AS found FROM view_rules WHERE agent_id = ? AND ${column} = ? LIMIT 1`,
      agentId,
      id,
    ) !== null
  );
}

/**
 * Whether an agent other than the given one (not revoked) reads the address
 * through any of its view rules: shared to it, or given by the user.
 */
export function isAddressReadByOthers(
  db: Db,
  addressId: AddressId,
  exceptAgentId: AgentId | null,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      `SELECT 1 AS found FROM view_rules vr
        JOIN agents a ON a.id = vr.agent_id
        WHERE vr.address_id = ? AND a.status != 'revoked' AND vr.agent_id IS NOT ?
        LIMIT 1`,
      addressId,
      exceptAgentId,
    ) !== null
  );
}

export function hasSharedViewRule(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      "SELECT 1 AS found FROM view_rules WHERE agent_id = ? AND address_id = ? AND origin = 'shared' LIMIT 1",
      agentId,
      addressId,
    ) !== null
  );
}

export function deleteSharedViewRules(
  db: Db,
  addressId: AddressId,
  agentId?: AgentId,
): void {
  if (agentId === undefined) {
    db.run(
      "DELETE FROM view_rules WHERE address_id = ? AND origin = 'shared'",
      addressId,
    );
  } else {
    db.run(
      "DELETE FROM view_rules WHERE address_id = ? AND agent_id = ? AND origin = 'shared'",
      addressId,
      agentId,
    );
  }
}

export function deleteViewRulesByAddress(db: Db, addressId: AddressId): void {
  db.run("DELETE FROM view_rules WHERE address_id = ?", addressId);
}

/**
 * Move the address owner's issued view rule to the new owner, drop the previous
 * owner's remaining rules on that address, and drop any redundant shared rule
 * the new owner previously held. Other agents' shared rules stay intact.
 */
export function transferAddressViewRules(
  db: Db,
  addressId: AddressId,
  fromAgentId: AgentId,
  toAgentId: AgentId,
): void {
  db.run(
    "DELETE FROM view_rules WHERE address_id = ? AND agent_id = ? AND origin = 'shared'",
    addressId,
    toAgentId,
  );
  db.run(
    "UPDATE view_rules SET agent_id = ? WHERE address_id = ? AND agent_id = ? AND origin = 'issued'",
    toAgentId,
    addressId,
    fromAgentId,
  );
  db.run(
    "DELETE FROM view_rules WHERE address_id = ? AND agent_id = ?",
    addressId,
    fromAgentId,
  );
}

/**
 * Whether an address is within the agent's reach: a view rule names it, or
 * the agent has it in the ledger. Other addresses look as if they do not exist.
 */
export function isAddressInView(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      `SELECT 1 AS found WHERE EXISTS (SELECT 1 FROM view_rules WHERE agent_id = ? AND address_id = ?)
        OR EXISTS (SELECT 1 FROM ledger_entries WHERE agent_id = ? AND address_id = ?)`,
      agentId,
      addressId,
      agentId,
      addressId,
    ) !== null
  );
}

/**
 * Whether any of the agent's view rules can match mail at the address: one
 * that names it, or one for every address. Unlike isAddressInView, the
 * ledger does not count, so a personal address stops being readable when
 * the user removes its rules, even if the agent registered services there.
 */
export function hasViewRuleFor(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): boolean {
  return (
    db.first(
      z.object({ found: z.literal(1) }),
      `SELECT 1 AS found FROM view_rules
        WHERE agent_id = ? AND (address_id = ? OR address_id IS NULL) LIMIT 1`,
      agentId,
      addressId,
    ) !== null
  );
}

/**
 * Every address named in the agent's view rules or ledger, in any state.
 * Callers decide which of them the agent may still reach.
 */
export function listAddressIdsInView(db: Db, agentId: AgentId): AddressId[] {
  return db
    .all(
      z.object({ address_id: AddressId }),
      `SELECT address_id FROM view_rules WHERE agent_id = ? AND address_id IS NOT NULL
        UNION SELECT address_id FROM ledger_entries WHERE agent_id = ?
        ORDER BY address_id`,
      agentId,
      agentId,
    )
    .map((row) => row.address_id);
}
