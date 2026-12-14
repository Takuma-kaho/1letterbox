// list_mails points an agent at get_code when verification mails are hidden
// from it, so it does not report that a code never came.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { codeSetup, dataOf } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { addressRow, mailRow } from "../../../test/helpers/rows";
import { LedgerEntryId, ViewRuleId, newId } from "../../shared/ids";
import type { OperationOutcome } from "../core/run-operation";
import { insertAddress } from "../../store/addresses";
import { insertLedgerEntry } from "../../store/ledger-entries";
import { insertMail } from "../../store/mails";
import { insertViewRule } from "../../store/view-rules";

const SECRET = "605142";

function messageOf(outcome: OperationOutcome): string | null {
  return outcome.kind === "result" ? outcome.result.message_id : null;
}

function waitingOf(outcome: OperationOutcome) {
  return (
    z
      .object({
        codes_waiting: z
          .array(
            z.object({
              address_id: z.string(),
              service: z.string(),
              received_at: z.string(),
            }),
          )
          .optional(),
      })
      .parse(dataOf(outcome)).codes_waiting ?? null
  );
}

describe("list_mails, when verification mails are hidden", () => {
  it("names the codes get_code could give, with the conditional A29, and never their values", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      await t.addCode({ value: SECRET });
      const listed = await t.agentCall("list_mails", {});
      return { listed, addressId: t.addressId };
    });
    expect(messageOf(outcome.listed)).toBe("A29");
    expect(waitingOf(outcome.listed)).toEqual([
      {
        address_id: outcome.addressId,
        service: "Example",
        received_at: "2026-11-30T00:00:00.000Z",
      },
    ]);
    expect(JSON.stringify(outcome.listed)).not.toContain(SECRET);
  });

  it("still says where codes are when none has arrived (A26)", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      return t.agentCall("list_mails", {});
    });
    expect(messageOf(outcome)).toBe("A26");
    expect(waitingOf(outcome)).toBeNull();
  });

  it("keeps the next-page text with the hint (A27)", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      for (const at of [1, 2])
        insertMail(db, mailRow({ address_id: t.addressId, received_at: at }));
      return t.agentCall("list_mails", { limit: 1 });
    });
    expect(messageOf(outcome)).toBe("A27");
  });

  it("names no codes on a later page, for another kind, another sender, or another address", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      await t.addCode();
      for (const at of [1, 2])
        insertMail(db, mailRow({ address_id: t.addressId, received_at: at }));
      const first = z
        .object({ next_cursor: z.string() })
        .parse(dataOf(await t.agentCall("list_mails", { limit: 1 })));
      const other = await t.agentCall("create_address", {
        request_key: "key-other-address",
      });
      const otherId = z
        .object({ address_id: z.string() })
        .parse(dataOf(other)).address_id;
      return [
        await t.agentCall("list_mails", {
          limit: 1,
          cursor: first.next_cursor,
        }),
        await t.agentCall("list_mails", { kind: "promo" }),
        await t.agentCall("list_mails", { from: "someone@else.example" }),
        await t.agentCall("list_mails", { address_id: otherId }),
      ];
    });
    for (const result of outcome) expect(waitingOf(result)).toBeNull();
  });

  it("gives the plain texts when the agent may see verification mails", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      db.run("UPDATE agents SET auth_mails = 'shown' WHERE id = ?", t.agent.id);
      await t.addCode();
      return t.agentCall("list_mails", {});
    });
    expect(messageOf(outcome)).toBe("A23");
    expect(waitingOf(outcome)).toBeNull();
  });

  it("SEC01 never names another agent's code, or a personal address's code of a service the agent did not register there", async () => {
    const outcome = await withDb(async (db) => {
      const owner = await codeSetup(db);
      await owner.addCode({ value: SECRET });
      const me = await codeSetup(db);
      const personal = addressRow({
        address: "owner@example.org",
        kind: "personal",
      });
      insertAddress(db, personal);
      insertViewRule(db, {
        id: newId(ViewRuleId),
        agent_id: me.agent.id,
        address_id: personal.id,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "connected",
        origin_id: null,
        created_at: 1_000,
      });
      insertLedgerEntry(db, {
        id: newId(LedgerEntryId),
        agent_id: me.agent.id,
        address_id: personal.id,
        service_id: me.serviceId,
        source: "reported",
        registered_at: 1_000,
      });
      await me.addCode({ addressId: personal.id, from: "x@bank.example.net" });
      return me.agentCall("list_mails", {});
    });
    expect(messageOf(outcome)).toBe("A26");
    expect(waitingOf(outcome)).toBeNull();
  });
});

describe("create_address", () => {
  it("tells the next steps of signing up (A28)", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      return t.agentCall("create_address", { request_key: "key-another" });
    });
    expect(messageOf(outcome)).toBe("A28");
  });
});
