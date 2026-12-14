// Which calls send a notice, and that a notice goes out only after the
// write is kept. The text and the sending are in notify.test.ts.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { approvalHarness, ownAddress } from "../../../test/helpers/approvals";
import { AGENT_OPERATIONS, codeSetup } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { fakeNotifier } from "../../../test/helpers/notifier";
import { userRow } from "../../../test/helpers/rows";
import { insertUser } from "../../store/users";

describe("notices from calls", () => {
  it("asks the user when get_code needs an approval (N01)", async () => {
    const outcome = await withDb(async (db) => {
      const { notifier, notices } = fakeNotifier();
      const t = await codeSetup(db, { notifier });
      await t.addCode({ verified: false });
      const result = await t.getCode();
      const approval = db.first(
        z.object({ id: z.string() }),
        "SELECT id FROM approval_requests",
      );
      return { result, notices, approval };
    });
    expect(outcome.result).toMatchObject({
      result: { status: "waiting_approval" },
    });
    expect(outcome.notices).toEqual([
      { kind: "approval_request", approval_id: outcome.approval?.id },
    ]);
  });

  it("asks the user when a send from a dedicated address needs an approval (N03)", async () => {
    const outcome = await withDb(async (db) => {
      insertUser(db, userRow());
      const { notifier, notices } = fakeNotifier();
      const t = await approvalHarness(
        db,
        AGENT_OPERATIONS,
        undefined,
        undefined,
        {
          notifier,
        },
      );
      const from = ownAddress(db, t.agent.id);
      const result = await t.agentCall("send_mail", {
        from_address_id: from,
        to: ["someone@example.org"],
        subject: "Hello",
        body: "Hi.",
        request_key: "key-send-1",
      });
      return { result, notices };
    });
    expect(outcome.result).toMatchObject({
      result: { status: "waiting_approval" },
    });
    expect(outcome.notices.map((n) => n.kind)).toEqual(["approval_request"]);
  });

  it("tells the user when an agent stops itself (N06)", async () => {
    const outcome = await withDb(async (db) => {
      insertUser(db, userRow());
      const { notifier, notices } = fakeNotifier();
      const t = await approvalHarness(
        db,
        AGENT_OPERATIONS,
        undefined,
        undefined,
        {
          notifier,
        },
      );
      await t.agentCall("suspend_self", { request_key: "key-stop-self" });
      return { notices, agentId: t.agent.id };
    });
    expect(outcome.notices).toEqual([
      { kind: "agent_suspended", agent_id: outcome.agentId, reason: "self" },
    ]);
  });

  it("sends nothing for a call that is refused", async () => {
    const notices = await withDb(async (db) => {
      insertUser(db, userRow());
      const fake = fakeNotifier();
      const t = await approvalHarness(
        db,
        AGENT_OPERATIONS,
        undefined,
        undefined,
        {
          notifier: fake.notifier,
        },
      );
      await t.agentCall("send_mail", {
        from_address_id: "adr_doesnotexist0000",
        to: ["someone@example.org"],
        subject: "Hello",
        body: "Hi.",
        request_key: "key-send-2",
      });
      return fake.notices;
    });
    expect(notices).toEqual([]);
  });
});
