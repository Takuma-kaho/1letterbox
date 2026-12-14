// Counting what an agent did, for stopping one that behaves unusually.
// The common flow around it is tested in test/security/sec13-anomaly.test.ts.
import { describe, expect, it } from "vitest";
import { withDb } from "../../../test/helpers/db";
import { addressRow, agentRow } from "../../../test/helpers/rows";
import { ANOMALY_OUT_OF_RANGE_SENDS } from "../../shared/config";
import {
  OutgoingMailId,
  SendRuleId,
  newId,
  randomPart,
} from "../../shared/ids";
import { insertAddress } from "../../store/addresses";
import { insertAgent } from "../../store/agents";
import type { Db } from "../../store/db";
import { insertOutgoingMail } from "../../store/outgoing-mails";
import { insertSendRule } from "../../store/send-rules";
import { isOverLimits } from "./anomaly";

const NOW = Date.UTC(2026, 11, 6, 12, 0);

function setup(db: Db) {
  const agent = agentRow();
  insertAgent(db, agent);
  const address = (kind: "dedicated" | "personal") => {
    const row = addressRow({
      address: `t${randomPart(10).toLowerCase()}@agent.example.com`,
      kind,
    });
    insertAddress(db, row);
    return row.id;
  };
  const dedicated = address("dedicated");
  const personal = address("personal");
  const send = (from: typeof dedicated, to: string, createdAt = NOW) => {
    const id = newId(OutgoingMailId);
    insertOutgoingMail(db, {
      id,
      agent_id: agent.id,
      from_address_id: from,
      to: [to],
      cc: [],
      recipient_count: 1,
      subject: "Made-up subject",
      body: "Made-up body.",
      message_id: `<${id}@agent.example.com>`,
      reply_to_mail_id: null,
      status: "waiting",
      created_at: createdAt,
      sent_at: null,
      delete_at: null,
    });
  };
  const allow = (recipient: string) =>
    insertSendRule(db, {
      id: newId(SendRuleId),
      agent_id: agent.id,
      scope: "dedicated",
      address_id: null,
      recipient,
      created_at: 1_000,
    });
  return { agent, dedicated, personal, send, allow };
}

describe("isOverLimits", () => {
  it("goes over when more mails than the limit go outside the range from dedicated addresses", async () => {
    const outcome = await withDb((db) => {
      const s = setup(db);
      for (let i = 0; i < ANOMALY_OUT_OF_RANGE_SENDS.count; i++)
        s.send(s.dedicated, "someone@example.net");
      const atLimit = isOverLimits(db, s.agent.id, NOW);
      s.send(s.dedicated, "someone@example.net");
      return { atLimit, over: isOverLimits(db, s.agent.id, NOW) };
    });
    expect(outcome).toEqual({ atLimit: false, over: true });
  });

  it("does not count mails within the range, mails from a personal address, or mails outside the window", async () => {
    const over = await withDb((db) => {
      const s = setup(db);
      s.allow("@example.org");
      for (let i = 0; i <= ANOMALY_OUT_OF_RANGE_SENDS.count; i++) {
        s.send(s.dedicated, "friend@example.org");
        s.send(s.personal, "someone@example.net");
        s.send(
          s.dedicated,
          "someone@example.net",
          NOW - ANOMALY_OUT_OF_RANGE_SENDS.window_ms - 1,
        );
      }
      return isOverLimits(db, s.agent.id, NOW);
    });
    expect(over).toBe(false);
  });

  it("stops counting a recipient once the user allows it", async () => {
    const over = await withDb((db) => {
      const s = setup(db);
      for (let i = 0; i <= ANOMALY_OUT_OF_RANGE_SENDS.count; i++)
        s.send(s.dedicated, "someone@example.net");
      s.allow("someone@example.net");
      return isOverLimits(db, s.agent.id, NOW);
    });
    expect(over).toBe(false);
  });
});
