// Hosted attachment rules keep only an agent-scoped tag in the lookup index.
// Decrypt labels for settings and export, never to decide file access.
import { z } from "zod";
import { AgentId, AttachmentRuleId } from "../shared/ids";
import type { Db, Row } from "./db";
import type { MailKeys } from "./mail-keys";

import {
  openSender,
  sealSender,
  SenderBox,
  type SealedSender,
} from "./sender-secrets";

/** The domain part of an address, as @domain, or null when it has none. */
export function senderDomainOf(address: string): string | null {
  const at = address.lastIndexOf("@");
  return at === -1 || at === address.length - 1
    ? null
    : address.slice(at).toLowerCase();
}

const Target = z.object({
  id: AttachmentRuleId,
  agent_id: AgentId,
  sender: z.string(),
});
const scope = (agent: AgentId) => "attachment:" + agent;

export function saveRuleBox(db: Db, id: AttachmentRuleId, rule: SealedSender) {
  db.run(
    "INSERT OR REPLACE INTO attachment_rule_boxes(rule_id,version,box) VALUES(?,?,?)",
    id,
    rule.version,
    rule.box,
  );
}

// Upgrade only earlier hosted rules, never a user-created self-hosted table.
// Compare the old ID and value when committing after the asynchronous seal.
export async function protectExistingRules(db: Db, keys: MailKeys) {
  for (;;) {
    const rows = db.all(
      Target,
      "SELECT id,agent_id,sender FROM attachment_rules WHERE instr(sender,'@')>0 LIMIT 64",
    );
    if (!rows.length) return;
    const batch = await Promise.all(
      rows.map(async (row) => ({
        row,
        rule: await sealSender(keys, scope(row.agent_id), row.sender),
      })),
    );
    db.transaction(() => {
      for (const { row, rule } of batch) {
        if (
          db.run(
            "UPDATE attachment_rules SET sender=? WHERE id=? AND agent_id=? AND sender=?",
            rule.tag,
            row.id,
            row.agent_id,
            row.sender,
          )
        )
          saveRuleBox(db, row.id, rule);
      }
    });
  }
}

export class PrivateAttachmentRules {
  private readonly tags = new Map<string, string>();
  private readonly labels = new Map<string, string>();
  private choice?: { agent: AgentId; sender: string; rule: SealedSender };

  constructor(private readonly keys: MailKeys) {}

  async prepareMatch(agent: AgentId, sender: string) {
    const address = sender.trim().toLowerCase();
    const domain = senderDomainOf(address);
    await Promise.all(
      [address, ...(domain ? [domain] : [])].map(async (text) => {
        this.tags.set(
          agent + ":" + text,
          await this.keys.senderTag(scope(agent), text),
        );
      }),
    );
  }
  tag(agent: AgentId, sender: string) {
    const value = this.tags.get(agent + ":" + sender);
    if (!value) throw new Error("Missing attachment lookup");
    return value;
  }

  async prepareChoice(agent: AgentId, sender: string) {
    this.choice = {
      agent,
      sender,
      rule: await sealSender(this.keys, scope(agent), sender),
    };
  }
  selected(agent: AgentId, sender: string) {
    if (this.choice?.agent !== agent || this.choice.sender !== sender)
      throw new Error("Missing attachment choice");
    return this.choice.rule;
  }

  async prepareList(db: Db, agent: AgentId) {
    const rows = db.all(
      SenderBox.extend({ sender: z.string() }),
      `SELECT a.sender,b.version,b.box FROM attachment_rules a JOIN attachment_rule_boxes b ON a.id=b.rule_id WHERE a.agent_id=?`,
      agent,
    );
    for (const row of rows)
      this.labels.set(
        row.sender,
        await openSender(this.keys, scope(agent), row.sender, row),
      );
  }
  label(tag: string) {
    const name = this.labels.get(tag);
    if (!name) throw new Error("Missing attachment label");
    return name;
  }
  async exportRow(db: Db, row: Row) {
    const target = Target.parse(row);
    const box = db.first(
      SenderBox,
      "SELECT version,box FROM attachment_rule_boxes WHERE rule_id=?",
      target.id,
    );
    if (!box) throw new Error("Missing export label");
    return {
      ...row,
      sender: await openSender(
        this.keys,
        scope(target.agent_id),
        target.sender,
        box,
      ),
    };
  }
}
