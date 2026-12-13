// The send_rules table: which recipients an agent may mail without approval.
// Each rule is either an exact email address or a domain starting with "@".
// See docs/04_design/02_internal/01_data_structure.md「3-16. `send_rules`」
import { z } from "zod";
import { SEND_RULE_SCOPES, type SendRuleScope } from "../shared/codes";
import { AddressId, AgentId, SendRuleId } from "../shared/ids";
import type { Db } from "./db";

export const SendRuleRow = z.object({
  id: SendRuleId,
  agent_id: AgentId,
  scope: z.enum(SEND_RULE_SCOPES),
  address_id: AddressId.nullable(),
  recipient: z.string(),
  created_at: z.number().int(),
});
export type SendRuleRow = z.infer<typeof SendRuleRow>;

export function insertSendRule(db: Db, row: SendRuleRow): void {
  db.run(
    `INSERT INTO send_rules (id, agent_id, scope, address_id, recipient, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`,
    row.id,
    row.agent_id,
    row.scope,
    row.address_id,
    row.recipient.toLowerCase(),
    row.created_at,
  );
}

export function findSendRule(db: Db, id: SendRuleId): SendRuleRow | null {
  return db.first(SendRuleRow, "SELECT * FROM send_rules WHERE id = ?", id);
}

export function listSendRules(
  db: Db,
  agentId: AgentId,
  scope?: SendRuleScope,
): SendRuleRow[] {
  if (scope === undefined) {
    return db.all(
      SendRuleRow,
      "SELECT * FROM send_rules WHERE agent_id = ? ORDER BY created_at, id",
      agentId,
    );
  }
  return db.all(
    SendRuleRow,
    "SELECT * FROM send_rules WHERE agent_id = ? AND scope = ? ORDER BY created_at, id",
    agentId,
    scope,
  );
}

export function listSendRulesForPersonalAddress(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
): SendRuleRow[] {
  return db.all(
    SendRuleRow,
    `SELECT * FROM send_rules
      WHERE agent_id = ? AND scope = 'personal' AND address_id = ?
      ORDER BY created_at, id`,
    agentId,
    addressId,
  );
}

export function deleteSendRule(
  db: Db,
  agentId: AgentId,
  id: SendRuleId,
): boolean {
  return (
    db.run(
      "DELETE FROM send_rules WHERE id = ? AND agent_id = ?",
      id,
      agentId,
    ) > 0
  );
}

/**
 * Whether one recipient address matches a send rule.
 * A rule starting with "@" matches any mailbox on that exact domain;
 * otherwise it must match the exact email address (case-insensitive).
 */
export function matchesSendRule(
  recipientEmail: string,
  ruleRecipient: string,
): boolean {
  const email = recipientEmail.trim().toLowerCase();
  const rule = ruleRecipient.trim().toLowerCase();
  if (email === "" || rule === "") return false;
  const at = email.lastIndexOf("@");
  if (at <= 0) return false;
  if (rule.startsWith("@")) {
    return email.slice(at) === rule;
  }
  return email === rule;
}

/** Whether every recipient in to/cc is covered by at least one send rule. */
export function allRecipientsAllowed(
  recipients: readonly string[],
  rules: readonly Pick<SendRuleRow, "recipient">[],
): boolean {
  if (recipients.length === 0) return false;
  return recipients.every((recipient) =>
    rules.some((rule) => matchesSendRule(recipient, rule.recipient)),
  );
}

/** Unique lowercase recipients not covered by any rule, in first-seen order. */
export function unmatchedRecipients(
  recipients: readonly string[],
  rules: readonly Pick<SendRuleRow, "recipient">[],
): string[] {
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const raw of recipients) {
    const email = raw.trim().toLowerCase();
    if (email === "" || seen.has(email)) continue;
    seen.add(email);
    if (!rules.some((rule) => matchesSendRule(email, rule.recipient))) {
      missing.push(email);
    }
  }
  return missing;
}

/** Remove the send rules of every agent for a personal address. */
export function deletePersonalSendRulesByAddress(
  db: Db,
  addressId: AddressId,
): void {
  db.run(
    "DELETE FROM send_rules WHERE scope = 'personal' AND address_id = ?",
    addressId,
  );
}
