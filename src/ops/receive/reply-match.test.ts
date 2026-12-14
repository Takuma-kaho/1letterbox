import { describe, expect, it } from "vitest";
import { FakeClock } from "../../../test/helpers/clock";
import { withDb } from "../../../test/helpers/db";
import { addressRow, agentRow, mailRow } from "../../../test/helpers/rows";
import { REPLY_WINDOW_MS } from "../../shared/config";
import { MailId, OutgoingMailId, newId } from "../../shared/ids";
import { insertAddress } from "../../store/addresses";
import { insertAgent } from "../../store/agents";
import { findMail, insertMail } from "../../store/mails";
import { insertOutgoingMail } from "../../store/outgoing-mails";
import { findReplyTarget, normalizeSubject } from "./reply-match";
import { storeReceivedMailInStore } from "./store-mail";

describe("reply-match (processing logic 5)", () => {
  it("strips repeated English and Japanese reply/forward prefixes", () => {
    expect(
      normalizeSubject("Re: RE: Fwd: 返信: 転送：  Project Update  "),
    ).toBe("Project Update");
    expect(normalizeSubject("  Re:   ")).toBe("");
  });

  it("matches replies by In-Reply-To/References, original mail Message-ID, or verified subject within 30 days", async () => {
    await withDb((db) => {
      const agent = agentRow({ name: "Muse" });
      const addr = addressRow({ address: "bot@agent.example.com" });
      insertAgent(db, agent);
      insertAddress(db, addr);

      const originalMail = mailRow({
        address_id: addr.id,
        from_address: "alice@example.com",
        subject: "Original thread",
        message_id: "<orig-thread@example.com>",
        received_at: 1000,
      });
      insertMail(db, originalMail);

      const now = REPLY_WINDOW_MS + 10_000;
      const olderSent = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: olderSent,
        agent_id: agent.id,
        from_address_id: addr.id,
        to: ["alice@example.com"],
        cc: ["carol@example.com"],
        recipient_count: 2,
        subject: "Status check",
        body: "Older",
        message_id: "<sent-older@agent.example.com>",
        reply_to_mail_id: originalMail.id,
        status: "sent",
        created_at: now - 20_000,
        sent_at: now - 20_000,
        delete_at: null,
      });

      const newerSent = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: newerSent,
        agent_id: agent.id,
        from_address_id: addr.id,
        to: ["alice@example.com"],
        cc: [],
        recipient_count: 1,
        subject: "Re: Status check",
        body: "Newer",
        message_id: "<sent-newer@agent.example.com>",
        reply_to_mail_id: null,
        status: "sent",
        created_at: now - 5_000,
        sent_at: now - 5_000,
        delete_at: null,
      });

      const expiredSent = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: expiredSent,
        agent_id: agent.id,
        from_address_id: addr.id,
        to: ["old@example.com"],
        cc: [],
        recipient_count: 1,
        subject: "Old topic",
        body: "Too old",
        message_id: "<sent-expired@agent.example.com>",
        reply_to_mail_id: null,
        status: "sent",
        created_at: now - REPLY_WINDOW_MS - 1,
        sent_at: now - REPLY_WINDOW_MS - 1,
        delete_at: null,
      });

      const boundarySent = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: boundarySent,
        agent_id: agent.id,
        from_address_id: addr.id,
        to: ["edge@example.com"],
        cc: [],
        recipient_count: 1,
        subject: "Edge topic",
        body: "Exact 30d",
        message_id: "<sent-edge@agent.example.com>",
        reply_to_mail_id: null,
        status: "sent",
        created_at: now - REPLY_WINDOW_MS,
        sent_at: now - REPLY_WINDOW_MS,
        delete_at: null,
      });

      // Header match via In-Reply-To against CC recipient, even if sender is unverified.
      expect(
        findReplyTarget(db, {
          from: "Carol@Example.COM",
          subject: "Completely different",
          sender_verified: false,
          in_reply_to: "<sent-older@agent.example.com>",
          references: [],
          received_at: now,
        }),
      ).toBe(olderSent);

      // Header match via References against the original mail the outgoing mail replied to.
      expect(
        findReplyTarget(db, {
          from: "alice@example.com",
          subject: "Other",
          sender_verified: false,
          in_reply_to: null,
          references: ["<orig-thread@example.com>"],
          received_at: now,
        }),
      ).toBe(olderSent);

      // Subject match picks the most recently sent candidate when verified.
      expect(
        findReplyTarget(db, {
          from: "alice@example.com",
          subject: "RE: 返信: Status check",
          sender_verified: true,
          in_reply_to: null,
          references: [],
          received_at: now,
        }),
      ).toBe(newerSent);

      // does not treat a mail as a reply when the subject matches but the sender is not verified.
      expect(
        findReplyTarget(db, {
          from: "alice@example.com",
          subject: "Re: Status check",
          sender_verified: false,
          in_reply_to: null,
          references: [],
          received_at: now,
        }),
      ).toBeNull();

      // Exact 30-day boundary matches; 1ms beyond 30 days does not.
      expect(
        findReplyTarget(db, {
          from: "edge@example.com",
          subject: "Re: Edge topic",
          sender_verified: true,
          in_reply_to: null,
          references: [],
          received_at: now,
        }),
      ).toBe(boundarySent);
      expect(
        findReplyTarget(db, {
          from: "old@example.com",
          subject: "Re: Old topic",
          sender_verified: true,
          in_reply_to: "<sent-expired@agent.example.com>",
          references: [],
          received_at: now,
        }),
      ).toBeNull();

      // storeReceivedMailInStore links reply_to_outgoing_id automatically.
      const incomingId = newId(MailId);
      storeReceivedMailInStore(
        { db, clock: new FakeClock(now) },
        {
          job: {
            mail_id: incomingId,
            address_id: addr.id,
            raw_key: `u/${incomingId}/raw`,
            received_at: now,
            stage: "store",
            sender_verified: true,
          },
          from: "alice@example.com",
          subject: "Re: Status check",
          agent_text: "Got it!",
          message_id: "<reply-1@example.com>",
          in_reply_to: "<sent-newer@agent.example.com>",
          references: ["<sent-newer@agent.example.com>"],
          hints: {
            has_code_or_link: false,
            is_bulk: false,
            is_automatic: false,
          },
          risk: [],
          attachments: [],
          codes: [],
        },
      );
      expect(findMail(db, incomingId)?.reply_to_outgoing_id).toBe(newerSent);
    });
  });

  it("returns null for empty sender, unknown sender, empty subject, non-matching subject, or missing original message_id", async () => {
    await withDb((db) => {
      const agent = agentRow({ name: "Muse" });
      const addr = addressRow({ address: "bot@agent.example.com" });
      insertAgent(db, agent);
      insertAddress(db, addr);

      const noMsgIdMail = mailRow({
        address_id: addr.id,
        from_address: "dan@example.com",
        subject: "No id",
        message_id: null,
        received_at: 1000,
      });
      insertMail(db, noMsgIdMail);

      const now = REPLY_WINDOW_MS + 10_000;
      insertOutgoingMail(db, {
        id: newId(OutgoingMailId),
        agent_id: agent.id,
        from_address_id: addr.id,
        to: ["dan@example.com"],
        cc: [],
        recipient_count: 1,
        subject: "Topic A",
        body: "Body",
        message_id: "<sent-dan@agent.example.com>",
        reply_to_mail_id: noMsgIdMail.id,
        status: "sent",
        created_at: now - 1000,
        sent_at: now - 1000,
        delete_at: null,
      });

      // Empty sender or sender with no candidates.
      expect(
        findReplyTarget(db, {
          from: "   ",
          subject: "Topic A",
          sender_verified: true,
          in_reply_to: null,
          references: [],
          received_at: now,
        }),
      ).toBeNull();
      expect(
        findReplyTarget(db, {
          from: "nobody@example.com",
          subject: "Topic A",
          sender_verified: true,
          in_reply_to: null,
          references: [],
          received_at: now,
        }),
      ).toBeNull();

      // Blank angle-bracket header IDs, original mail without Message-ID, and non-matching / empty subject.
      expect(
        findReplyTarget(db, {
          from: "dan@example.com",
          subject: "Re: ",
          sender_verified: true,
          in_reply_to: "<>",
          references: ["   ", "<unrelated@example.com>"],
          received_at: now,
        }),
      ).toBeNull();
      expect(
        findReplyTarget(db, {
          from: "dan@example.com",
          subject: "Different topic",
          sender_verified: true,
          in_reply_to: "<other@example.com>",
          references: [],
          received_at: now,
        }),
      ).toBeNull();
    });
  });
});
