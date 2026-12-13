import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { addressRow, agentRow } from "../../test/helpers/rows";
import {
  OutgoingAttachmentId,
  OutgoingMailId,
  UserId,
  newId,
} from "../shared/ids";
import { outgoingAttachmentKey } from "./files";
import { insertAddress } from "./addresses";
import { insertAgent } from "./agents";
import {
  countSentRecipientsSince,
  findOutgoingAttachment,
  findOutgoingMail,
  insertOutgoingAttachment,
  insertOutgoingMail,
  listOutgoingAttachments,
  listScreenOutgoingMails,
  markOutgoingMailSent,
  updateOutgoingMailStatus,
} from "./outgoing-mails";

describe("outgoing_mails and outgoing_attachments store", () => {
  it("stores outgoing mails, tracks sent counts by day window, and manages attachments", async () => {
    await withDb((db) => {
      const agent = agentRow({ name: "Muse-Send" });
      const addr = addressRow({ address: "send@agent.example.com" });
      insertAgent(db, agent);
      insertAddress(db, addr);

      const dayStart = 100_000;
      const oldMailId = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: oldMailId,
        agent_id: agent.id,
        from_address_id: addr.id,
        to: ["old@example.com"],
        cc: [],
        recipient_count: 1,
        subject: "Yesterday",
        body: "Old",
        message_id: `<${oldMailId}@agent.example.com>`,
        reply_to_mail_id: null,
        status: "sent",
        created_at: dayStart - 10,
        sent_at: dayStart - 1,
        delete_at: null,
      });

      const todayMailId = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: todayMailId,
        agent_id: agent.id,
        from_address_id: addr.id,
        to: ["a@example.com", "b@example.com"],
        cc: ["c@example.com"],
        recipient_count: 3,
        subject: "Today",
        body: "Hello",
        message_id: `<${todayMailId}@agent.example.com>`,
        reply_to_mail_id: null,
        status: "waiting",
        created_at: dayStart,
        sent_at: null,
        delete_at: null,
      });

      // Waiting mails do not count as sent.
      expect(countSentRecipientsSince(db, agent.id, dayStart)).toBe(0);

      markOutgoingMailSent(
        db,
        todayMailId,
        "<cf-assigned@agent.example.com>",
        dayStart,
      );
      const updated = findOutgoingMail(db, todayMailId);
      expect(updated?.status).toBe("sent");
      expect(updated?.message_id).toBe("<cf-assigned@agent.example.com>");
      expect(updated?.sent_at).toBe(dayStart);
      // Exact boundary counts today's 3 recipients and excludes sent_at = dayStart - 1.
      expect(countSentRecipientsSince(db, agent.id, dayStart)).toBe(3);

      const rejectedId = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: rejectedId,
        agent_id: agent.id,
        from_address_id: addr.id,
        to: ["d@example.com"],
        cc: [],
        recipient_count: 1,
        subject: "Blocked",
        body: "Nope",
        message_id: `<${rejectedId}@agent.example.com>`,
        reply_to_mail_id: null,
        status: "waiting",
        created_at: dayStart + 5,
        sent_at: null,
        delete_at: null,
      });
      updateOutgoingMailStatus(db, rejectedId, "rejected");
      expect(findOutgoingMail(db, rejectedId)?.status).toBe("rejected");
      expect(countSentRecipientsSince(db, agent.id, dayStart)).toBe(3);

      const attId = newId(OutgoingAttachmentId);
      insertOutgoingAttachment(db, {
        id: attId,
        outgoing_mail_id: todayMailId,
        name: "notes.txt",
        type: "text/plain",
        size: 12,
        content_key: outgoingAttachmentKey(newId(UserId), todayMailId, attId),
      });
      expect(findOutgoingAttachment(db, attId)?.name).toBe("notes.txt");
      expect(listOutgoingAttachments(db, todayMailId)).toHaveLength(1);

      const screenRows = listScreenOutgoingMails(db, {
        agent_id: agent.id,
        address_id: addr.id,
        query: "today",
        before: null,
        limit: 20,
      });
      expect(screenRows.map((r) => r.id)).toEqual([todayMailId]);
      expect(screenRows[0]?.has_attachments).toBe(true);
    });
  });
});
