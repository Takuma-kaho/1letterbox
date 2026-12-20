// Self-hosted view rules that let agents read personal mail by default (F14), made
// with origin `connected` and the mail connection as their origin. They are
// made when a personal address is connected for the first time, for every
// agent that is not revoked, and when an agent is registered, for every
// personal address in any state. Reconnecting makes none, so a rule the user
// removed does not come back.
// See docs/04_design/01_external/04_crud.md「2-3. 権限と設定」 and
// docs/04_design/01_external/07_security.md「5-1. 権限と初期値」
import {
  ViewRuleId,
  newId,
  type AddressId,
  type AgentId,
  type MailConnectionId,
} from "../../shared/ids";
import { listAgents } from "../../store/agents";
import type { Db } from "../../store/db";
import { listPersonalConnections } from "../../store/mail-connections";
import { insertViewRule } from "../../store/view-rules";

function insertConnectedRule(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
  connectionId: MailConnectionId,
  now: number,
): void {
  insertViewRule(db, {
    id: newId(ViewRuleId),
    agent_id: agentId,
    address_id: addressId,
    sender: null,
    service_id: null,
    mail_kind: null,
    origin: "connected",
    origin_id: connectionId,
    created_at: now,
  });
}

/** Let every agent that is not revoked read a newly connected personal address. */
export function grantNewPersonalAddress(
  db: Db,
  addressId: AddressId,
  connectionId: MailConnectionId,
  now: number,
): void {
  for (const agent of listAgents(db)) {
    if (agent.status === "revoked") continue;
    insertConnectedRule(db, agent.id, addressId, connectionId, now);
  }
}

/**
 * Let a newly registered agent read every personal address, whether it is
 * connected, waiting, or disconnected, so it can read the mail once the
 * address is connected again.
 */
export function grantPersonalAddressesToNewAgent(
  db: Db,
  agentId: AgentId,
  now: number,
): void {
  for (const c of listPersonalConnections(db))
    insertConnectedRule(db, agentId, c.address_id, c.connection_id, now);
}
