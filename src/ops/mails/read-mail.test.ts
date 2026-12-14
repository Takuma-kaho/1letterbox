import { describe, expect, it } from "vitest";
import { withDb } from "../../../test/helpers/db";
import { agentWithAddress } from "../../../test/helpers/mailbox";
import { AttachmentId, MailId, newId } from "../../shared/ids";
import { AGENT_MESSAGES } from "../../shared/messages";
import { insertAttachment } from "../../store/mails";

const TEXT = `Welcome. Start here: https://shop.example/start\nYour code: ${AGENT_MESSAGES.A16}`;

describe("read_mail", () => {
  it("returns the mail with its content after the notice, links of a verified sender, and attachments asked for by default", async () => {
    const [outcome, mail, attachmentId] = await withDb(async (db) => {
      const { caller, add } = await agentWithAddress(db);
      const mail = add({
        agent_text: TEXT,
        subject: "Welcome",
        from_address: "news@shop.example",
        received_at: 5_000,
      });
      const attachmentId = newId(AttachmentId);
      insertAttachment(db, {
        id: attachmentId,
        mail_id: mail.id,
        name: "a.pdf",
        type: "application/pdf",
        size: 4,
        content_key: "k",
        blocked: null,
        checked: true,
      });
      return [
        await caller.call("read_mail", { mail_id: mail.id }),
        mail,
        attachmentId,
      ] as const;
    });
    expect(outcome).toEqual({
      kind: "result",
      result: {
        status: "ok",
        message_id: "A23",
        data: {
          mail_id: mail.id,
          sender_verified: true,
          risk: [],
          received_at: new Date(5_000).toISOString(),
          kind: "notice",
          mail_content: {
            notice: AGENT_MESSAGES.A13,
            from: "news@shop.example",
            subject: "Welcome",
            text: TEXT,
            links: [
              { url: "https://shop.example/start", sender_verified: true },
            ],
            attachments: [
              {
                attachment_id: attachmentId,
                name: "a.pdf",
                type: "application/pdf",
                size: 4,
                status: "needs_approval",
              },
            ],
          },
        },
      },
    });
  });

  it("gives no links of an unverified sender by default, and hides them in the text too", async () => {
    const outcome = await withDb(async (db) => {
      const { caller, add } = await agentWithAddress(db);
      const mail = add({ agent_text: TEXT, sender_verified: false });
      return caller.call("read_mail", { mail_id: mail.id });
    });
    expect(outcome).toMatchObject({
      result: {
        data: {
          mail_content: {
            text: `Welcome. Start here: ${AGENT_MESSAGES.A24}\nYour code: ${AGENT_MESSAGES.A16}`,
            links: [],
          },
        },
      },
    });
  });

  it("gives no links of a labeled mail, even to an agent set to get all links, and says why in the text", async () => {
    const outcome = await withDb(async (db) => {
      const { caller, add } = await agentWithAddress(db, { links: "all" });
      const mail = add({ agent_text: TEXT, risk: ["injection_phrase"] });
      return caller.call("read_mail", { mail_id: mail.id });
    });
    expect(outcome).toMatchObject({
      result: {
        data: {
          risk: ["injection_phrase"],
          mail_content: {
            text: `Welcome. Start here: ${AGENT_MESSAGES.A25}\nYour code: ${AGENT_MESSAGES.A16}`,
            links: [],
          },
        },
      },
    });
  });

  it("gives links of an unverified sender, marked as such, when the agent is set to get all links", async () => {
    const outcome = await withDb(async (db) => {
      const { caller, add } = await agentWithAddress(db, { links: "all" });
      const mail = add({ agent_text: TEXT, sender_verified: false });
      return caller.call("read_mail", { mail_id: mail.id });
    });
    expect(outcome).toMatchObject({
      result: {
        data: {
          mail_content: {
            text: TEXT,
            links: [
              { url: "https://shop.example/start", sender_verified: false },
            ],
          },
        },
      },
    });
  });

  it("returns not_found for quarantined, hidden, and hidden auth mail, and for a mail that does not exist", async () => {
    const outcomes = await withDb(async (db) => {
      const { caller, add } = await agentWithAddress(db);
      const ids = [
        add({ status: "quarantined", quarantine_reason: "paused_address" }).id,
        add({ hidden_from_agents: true }).id,
        add({ kind: "auth" }).id,
        newId(MailId),
      ];
      return Promise.all(
        ids.map((id) => caller.call("read_mail", { mail_id: id })),
      );
    });
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({
        result: { status: "not_found", message_id: "A07" },
      });
  });

  it("returns invalid_input for something that is not a mail ID", async () => {
    const outcome = await withDb(async (db) => {
      const { caller } = await agentWithAddress(db);
      return caller.call("read_mail", { mail_id: "adr_0000000000000000" });
    });
    expect(outcome).toMatchObject({
      result: { status: "invalid_input", message_params: { field: "mail_id" } },
    });
  });
});
