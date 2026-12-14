import { describe, expect, it } from "vitest";
import { z } from "zod";
import { withDb } from "../../../test/helpers/db";
import { agentWithAddress } from "../../../test/helpers/mailbox";
import { addressRow, mailRow } from "../../../test/helpers/rows";
import { newId, ViewRuleId } from "../../shared/ids";
import type { MailKind } from "../../shared/codes";
import { insertAddress } from "../../store/addresses";
import { insertMail } from "../../store/mails";
import { insertViewRule } from "../../store/view-rules";

const Listed = z.object({
  result: z.object({
    status: z.literal("ok"),
    data: z.object({
      mails: z.array(
        z.object({
          mail_id: z.string(),
          sender_verified: z.boolean(),
          risk: z.array(z.string()),
          to: z.string(),
          received_at: z.string(),
          kind: z.string(),
          has_attachments: z.boolean(),
          mail_content: z.object({ from: z.string(), subject: z.string() }),
        }),
      ),
      next_cursor: z.string().nullable(),
    }),
  }),
});

function listed(outcome: unknown) {
  return Listed.parse(outcome).result.data;
}

function ids(outcome: unknown): string[] {
  return listed(outcome).mails.map((m) => m.mail_id);
}

describe("list_mails", () => {
  it("lists the mails of the agent's own address, newest first, with the sender and subject as mail content", async () => {
    const [outcome, older, newer] = await withDb(async (db) => {
      const { caller, add } = await agentWithAddress(db);
      const older = add({ received_at: 1_000 });
      const newer = add({
        received_at: 2_000,
        from_address: "billing@example.org",
        subject: "Your invoice",
        sender_verified: false,
        kind: "other",
        risk: ["misleading_link"],
      });
      return [await caller.call("list_mails"), older, newer] as const;
    });
    const data = listed(outcome);
    expect(data.mails.map((m) => m.mail_id)).toEqual([newer.id, older.id]);
    expect(data.mails[0]).toMatchObject({
      mail_id: newer.id,
      sender_verified: false,
      risk: ["misleading_link"],
      received_at: new Date(2_000).toISOString(),
      kind: "other",
      has_attachments: false,
      mail_content: { from: "billing@example.org", subject: "Your invoice" },
    });
    expect(data.mails[0]?.to).toMatch(/@agent\.example\.com$/);
    expect(data.mails[1]?.risk).toEqual([]);
    expect(data.next_cursor).toBeNull();
  });

  it("does not list quarantined, discarded, or hidden mails", async () => {
    const outcome = await withDb(async (db) => {
      const { caller, add } = await agentWithAddress(db);
      add({ status: "quarantined", quarantine_reason: "paused_address" });
      add({ status: "discarded" });
      add({ hidden_from_agents: true });
      return caller.call("list_mails");
    });
    expect(ids(outcome)).toEqual([]);
  });

  it("hides auth mails unless the agent is set to see them", async () => {
    const [hidden, shown] = await withDb(async (db) => {
      const first = await agentWithAddress(db);
      first.add({ kind: "auth" });
      const second = await agentWithAddress(db, { auth_mails: "shown" });
      const shownMail = second.add({ kind: "auth" });
      return [
        ids(await first.caller.call("list_mails")),
        [ids(await second.caller.call("list_mails")), shownMail.id],
      ] as const;
    });
    expect(hidden).toEqual([]);
    expect(shown[0]).toEqual([shown[1]]);
  });

  it("matches view rules by sender, by service domain and subdomain, and by kind", async () => {
    const result = await withDb(async (db) => {
      const owner = await agentWithAddress(db);
      const viewer = await agentWithAddress(db);
      db.run(
        "INSERT INTO services (id, name, created_at) VALUES ('svc_000000000000shop', 'Shop', 1)",
      );
      db.run(
        "INSERT INTO service_domains (service_id, domain, added_at) VALUES ('svc_000000000000shop', 'shop.example', 1)",
      );
      const rule = (fields: {
        sender?: string;
        service_id?: string;
        mail_kind?: MailKind;
      }) =>
        insertViewRule(db, {
          id: newId(ViewRuleId),
          agent_id: viewer.caller.agent.id,
          address_id: owner.addressId,
          sender: fields.sender ?? null,
          service_id:
            fields.service_id === undefined
              ? null
              : z.string().brand<"ServiceId">().parse(fields.service_id),
          mail_kind: fields.mail_kind ?? null,
          origin: "manual",
          origin_id: null,
          created_at: 1,
        });
      rule({ sender: "friend@example.com" });
      rule({ service_id: "svc_000000000000shop" });
      rule({ mail_kind: "promo" });
      const bySender = owner.add({ from_address: "friend@example.com" });
      const byDomain = owner.add({ from_address: "no-reply@shop.example" });
      const bySubdomain = owner.add({ from_address: "a@mail.shop.example" });
      const byKind = owner.add({ kind: "promo" });
      owner.add({ from_address: "a@fakeshop.example" });
      owner.add({ from_address: "other@example.com" });
      return {
        visible: ids(await viewer.caller.call("list_mails")).sort(),
        expected: [bySender.id, byDomain.id, bySubdomain.id, byKind.id].sort(),
      };
    });
    expect(result.visible).toEqual(result.expected);
  });

  it("shows a reply to a mail the agent sent only while it can still send from that personal address", async () => {
    const result = await withDb(async (db) => {
      const { caller } = await agentWithAddress(db);
      const personal = addressRow({
        kind: "personal",
        address: "me@personal.example",
      });
      insertAddress(db, personal);
      db.run(
        `INSERT INTO outgoing_mails (id, agent_id, from_address_id, "to", cc, recipient_count, subject, body,
          message_id, status, created_at) VALUES ('out_0000000000000001', ?, ?, '[]', '[]', 1, 's', 'b', 'mid', 'sent', 1)`,
        caller.agent.id,
        personal.id,
      );
      const reply = mailRow({
        address_id: personal.id,
        reply_to_outgoing_id: z
          .string()
          .brand<"OutgoingMailId">()
          .parse("out_0000000000000001"),
      });
      insertMail(db, reply);
      const without = ids(await caller.call("list_mails"));
      db.run(
        "INSERT INTO personal_senders (id, agent_id, address_id, allowed_at) VALUES ('ps_0000000000000001', ?, ?, 1)",
        caller.agent.id,
        personal.id,
      );
      const withSender = ids(await caller.call("list_mails"));
      return { without, withSender, reply: reply.id };
    });
    expect(result.without).toEqual([]);
    expect(result.withSender).toEqual([result.reply]);
  });

  it("filters by address, sender, kind and time, and pages with the cursor", async () => {
    const result = await withDb(async (db) => {
      const { caller, add, addressId } = await agentWithAddress(db);
      const a = add({ received_at: 1_000, from_address: "a@example.net" });
      const b = add({ received_at: 2_000, kind: "promo" });
      const c = add({ received_at: 3_000 });
      const byFrom = ids(
        await caller.call("list_mails", { from: " A@Example.net " }),
      );
      const byKind = ids(await caller.call("list_mails", { kind: "promo" }));
      const since = ids(
        await caller.call("list_mails", {
          since: new Date(2_000).toISOString(),
        }),
      );
      const byAddress = ids(
        await caller.call("list_mails", { address_id: addressId }),
      );
      const first = listed(await caller.call("list_mails", { limit: 2 }));
      const second = listed(
        await caller.call("list_mails", {
          limit: 2,
          cursor: first.next_cursor,
        }),
      );
      return { a, b, c, byFrom, byKind, since, byAddress, first, second };
    });
    expect(result.byFrom).toEqual([result.a.id]);
    expect(result.byKind).toEqual([result.b.id]);
    expect(result.since).toEqual([result.c.id, result.b.id]);
    expect(result.byAddress).toHaveLength(3);
    expect(result.first.mails.map((m) => m.mail_id)).toEqual([
      result.c.id,
      result.b.id,
    ]);
    expect(result.second.mails.map((m) => m.mail_id)).toEqual([result.a.id]);
    expect(result.second.next_cursor).toBeNull();
  });
});
