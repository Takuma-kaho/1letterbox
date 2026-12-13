// SEC05: a code from a sender that could not be verified, or from a mail with
// suspicious signs, always waits for the user even with no confirmation set.
// On a shared dedicated address, an unregistered service also waits.
// See docs/05_development/00_test_plan.md「6-1. 項目一覧」
import { describe, expect, it } from "vitest";
import { ViewRuleId, newId } from "../../src/shared/ids";
import { insertAgent } from "../../src/store/agents";
import { insertViewRule } from "../../src/store/view-rules";
import { codeSetup } from "../helpers/codes";
import { withDb } from "../helpers/db";
import { agentRow } from "../helpers/rows";

describe("SEC05 codes from unverified or risky senders", () => {
  it("SEC05 waits for approval for an unverified code even with no confirmation set", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      await t.addCode({ verified: false });
      return t.getCode();
    });
    expect(outcome).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
  });

  it("SEC05 waits for approval for a code in a mail with suspicious signs", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      await t.addCode({ risk: ["injection_phrase"] });
      return t.getCode();
    });
    expect(outcome).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
  });

  it("SEC05 waits for approval for an unregistered service on a shared dedicated address", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const peer = agentRow();
      insertAgent(db, peer);
      insertViewRule(db, {
        id: newId(ViewRuleId),
        agent_id: peer.id,
        address_id: t.addressId,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "shared",
        origin_id: null,
        created_at: 1_000,
      });
      await t.addCode({ from: "no-reply@unregistered.example.org" });
      return t.getCode({ address_id: t.addressId });
    });
    expect(outcome).toMatchObject({ result: { status: "waiting_approval" } });
  });
});
