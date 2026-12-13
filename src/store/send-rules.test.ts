import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { agentRow } from "../../test/helpers/rows";
import { SendRuleId, newId } from "../shared/ids";
import { insertAgent } from "./agents";
import {
  allRecipientsAllowed,
  deleteSendRule,
  findSendRule,
  insertSendRule,
  listSendRules,
  matchesSendRule,
  unmatchedRecipients,
} from "./send-rules";

describe("send_rules store and matching", () => {
  it("matches exact addresses and @domain rules without subdomain or suffix spoofing", () => {
    expect(matchesSendRule("Alice@Example.COM", "alice@example.com")).toBe(
      true,
    );
    expect(matchesSendRule("bob@example.com", "alice@example.com")).toBe(false);

    expect(matchesSendRule("bob@example.com", "@example.com")).toBe(true);
    expect(matchesSendRule("bob@sub.example.com", "@example.com")).toBe(false);
    expect(matchesSendRule("bob@evil-example.com", "@example.com")).toBe(false);
    expect(matchesSendRule("not-an-email", "@example.com")).toBe(false);
    expect(matchesSendRule("", "@example.com")).toBe(false);

    expect(
      allRecipientsAllowed(
        ["alice@example.com", "support@partner.org"],
        [{ recipient: "@example.com" }, { recipient: "support@partner.org" }],
      ),
    ).toBe(true);
    expect(
      allRecipientsAllowed(
        ["alice@example.com", "stranger@other.org"],
        [{ recipient: "@example.com" }],
      ),
    ).toBe(false);
    expect(allRecipientsAllowed([], [{ recipient: "@example.com" }])).toBe(
      false,
    );
    expect(
      unmatchedRecipients(
        [
          "Alice@Example.com",
          "partner@outside.example",
          "PARTNER@OUTSIDE.EXAMPLE",
          " ",
          "other@third.example",
        ],
        [{ recipient: "@example.com" }],
      ),
    ).toEqual(["partner@outside.example", "other@third.example"]);
  });

  it("inserts, lists by scope, and deletes send rules for the owning agent", async () => {
    await withDb((db) => {
      const a1 = agentRow({ name: "Muse-1" });
      const a2 = agentRow({ name: "Muse-2" });
      insertAgent(db, a1);
      insertAgent(db, a2);

      const ruleId = newId(SendRuleId);
      insertSendRule(db, {
        id: ruleId,
        agent_id: a1.id,
        scope: "dedicated",
        address_id: null,
        recipient: "@Example.COM",
        created_at: 1000,
      });

      expect(findSendRule(db, ruleId)?.recipient).toBe("@example.com");
      expect(listSendRules(db, a1.id, "dedicated")).toHaveLength(1);
      expect(listSendRules(db, a1.id, "personal")).toHaveLength(0);
      expect(deleteSendRule(db, a2.id, ruleId)).toBe(false);
      expect(deleteSendRule(db, a1.id, ruleId)).toBe(true);
      expect(listSendRules(db, a1.id)).toHaveLength(0);
    });
  });
});
