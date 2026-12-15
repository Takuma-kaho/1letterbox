// The attachment_rules table: per agent and sender, how received attachments
// are given. A sender is an address (lower case) or a whole domain written
// as @domain. A rule for the address wins over one for its domain.
// See docs/04_design/02_internal/01_data_structure.md「3-27. `attachment_rules`」
import { z } from "zod";
import { ATTACHMENT_MODES, type AttachmentMode } from "../shared/codes";
import {
  AgentId,
  AttachmentRuleId,
  newId,
  type AgentId as AgentIdType,
} from "../shared/ids";
import { saveRuleBox, senderDomainOf } from "./private-attachment-rules";
import type { Db } from "./db";

export const AttachmentRuleRow = z.object({
  id: AttachmentRuleId,
  agent_id: AgentId,
  sender: z.string(),
  mode: z.enum(ATTACHMENT_MODES),
  created_at: z.number().int(),
});
export type AttachmentRuleRow = z.infer<typeof AttachmentRuleRow>;

/** The rule that applies to mail from this sender address, or null. */
export function findAttachmentRuleFor(
  db: Db,
  agentId: AgentIdType,
  fromAddress: string,
): AttachmentRuleRow | null {
  const address = fromAddress.trim().toLowerCase();
  const domain = senderDomainOf(address);
  const exact = db.mail ? db.mail.rules.tag(agentId, address) : address;
  const group = db.mail
    ? db.mail.rules.tag(agentId, domain ?? address)
    : (domain ?? address);
  return db.first(
    AttachmentRuleRow,
    `SELECT * FROM attachment_rules WHERE agent_id = ? AND sender IN (?, ?)
      ORDER BY CASE WHEN sender = ? THEN 0 ELSE 1 END LIMIT 1`,
    agentId,
    exact,
    group,
    exact,
  );
}

export function listAttachmentRules(
  db: Db,
  agentId: AgentIdType,
): AttachmentRuleRow[] {
  const rows = db.all(
    AttachmentRuleRow,
    "SELECT * FROM attachment_rules WHERE agent_id = ? ORDER BY sender",
    agentId,
  );
  const rules = db.mail?.rules;
  if (!rules) return rows;
  return rows
    .map((row) => ({ ...row, sender: rules.label(row.sender) }))
    .sort((a, b) => a.sender.localeCompare(b.sender));
}

/** Set the mode for a sender, keeping the rule's ID when it exists. */
export function upsertAttachmentRule(
  db: Db,
  row: { agent_id: AgentIdType; sender: string; mode: AttachmentMode },
  now: number,
): void {
  const rule = db.mail?.rules.selected(row.agent_id, row.sender);
  const key = rule?.tag ?? row.sender;
  db.run(
    `INSERT INTO attachment_rules (id, agent_id, sender, mode, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(agent_id, sender) DO UPDATE SET mode = excluded.mode`,
    newId(AttachmentRuleId),
    row.agent_id,
    key,
    row.mode,
    now,
  );
  if (rule) {
    const saved = db.first(
      z.object({ id: AttachmentRuleId }),
      "SELECT id FROM attachment_rules WHERE agent_id=? AND sender=?",
      row.agent_id,
      key,
    );
    if (!saved) throw new Error("Missing attachment rule");
    saveRuleBox(db, saved.id, rule);
  }
}

/** Remove a sender's rule. True when there was one. */
export function deleteAttachmentRule(
  db: Db,
  agentId: AgentIdType,
  sender: string,
): boolean {
  return (
    db.run(
      "DELETE FROM attachment_rules WHERE agent_id = ? AND sender = ?",
      agentId,
      db.mail?.rules.selected(agentId, sender).tag ?? sender,
    ) > 0
  );
}
