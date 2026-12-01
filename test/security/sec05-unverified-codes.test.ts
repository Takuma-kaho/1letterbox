// SEC05: a code from a sender that could not be verified always waits for
// the user, even when the service is set to no confirmation.
// See docs/05_development/00_test_plan.md「6-1. 項目一覧」
import { describe, expect, it } from "vitest";
import { codeSetup } from "../helpers/codes";
import { withDb } from "../helpers/db";

describe("SEC05 codes from unverified senders", () => {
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

  it("SEC05 waits for approval for a code of a service the agent has not registered", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      await t.addCode({ from: "no-reply@unregistered.example.org" });
      return t.getCode({ address_id: t.addressId });
    });
    expect(outcome).toMatchObject({ result: { status: "waiting_approval" } });
  });
});
