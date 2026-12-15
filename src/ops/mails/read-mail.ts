// read_mail: an agent reads one mail it may read. Everything the sender
// wrote is inside mail_content, after a notice not to follow it.
// - Codes and login links were hidden when the mail was stored.
// - Links: by default only mails with a verified sender give links. For
//   other mails the links are left out of `links` and hidden in the text too,
//   so they do not reach the agent another way. A mail with a risk label
//   never gives links, whatever the agent's link setting.
// - risk is outside mail_content, since the sender did not write it.
// - Received attachments are listed with whether get_attachment gives them
//   (provided), asks the user (needs_approval), or never does (withheld).
// See docs/04_design/01_external/06_data_exchange.md「3-3. メールを読んだ結果」
import { z } from "zod";
import { MailId } from "../../shared/ids";
import { AGENT_MESSAGES } from "../../shared/messages";
import { toIso } from "../../shared/time";
import type { AttachmentStatus } from "../../shared/codes";
import { findAgent } from "../../store/agents";
import { findVisibleMail, listAttachmentsByMail } from "../../store/mails";
import { attachmentAccess } from "./attachment-access";
import type { OperationDefinition } from "../core/operation";

const Input = z.strictObject({ mail_id: MailId });
type Input = z.infer<typeof Input>;

const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"'\])]+/gi;

type Output = {
  mail_id: string;
  sender_verified: boolean;
  risk: string[];
  received_at: string;
  kind: string;
  mail_content: {
    notice: string;
    from: string;
    subject: string;
    text: string;
    links: { url: string; sender_verified: boolean }[];
    attachments: {
      attachment_id: string;
      name: string;
      type: string;
      size: number;
      status: AttachmentStatus;
    }[];
  };
};

export const readMail: OperationDefinition<Input, Output> = {
  name: "read_mail",
  async prepare(_config, raw, db, actor) {
    const input = Input.safeParse(raw);
    if (db?.mail && input.success)
      await db.mail.one(
        db,
        input.data.mail_id,
        true,
        actor?.type === "agent" ? actor.agent_id : undefined,
      );
  },
  actors: ["agent"],
  input: Input,
  writes: false,
  tier: () => 1,
  // Mail out of reach, quarantined, or hidden looks as if it does not exist.
  inScope: (ctx, input) =>
    ctx.actor.type === "agent" &&
    findVisibleMail(ctx.db, ctx.actor.agent_id, input.mail_id) !== null,
  run(ctx, input) {
    if (ctx.actor.type !== "agent")
      return { status: "not_available", message_id: "A18" };
    const mail = findVisibleMail(ctx.db, ctx.actor.agent_id, input.mail_id);
    const agent = findAgent(ctx.db, ctx.actor.agent_id);
    if (mail === null || agent === null)
      return { status: "not_found", message_id: "A07" };
    const risky = mail.risk.length > 0;
    const givesLinks =
      !risky && (mail.sender_verified || agent.links === "all");
    const urls = [...new Set(mail.agent_text.match(URL_IN_TEXT) ?? [])];
    const text = givesLinks
      ? mail.agent_text
      : mail.agent_text.replace(
          URL_IN_TEXT,
          risky ? AGENT_MESSAGES.A25 : AGENT_MESSAGES.A24,
        );
    return {
      status: "ok",
      data: {
        mail_id: mail.id,
        sender_verified: mail.sender_verified,
        risk: mail.risk,
        received_at: toIso(mail.received_at),
        kind: mail.kind,
        mail_content: {
          notice: AGENT_MESSAGES.A13,
          from: mail.from_address,
          subject: mail.subject,
          text,
          links: givesLinks
            ? urls.map((url) => ({
                url,
                sender_verified: mail.sender_verified,
              }))
            : [],
          attachments: listAttachmentsByMail(ctx.db, mail.id).map((file) => ({
            attachment_id: file.id,
            name: file.name,
            type: file.type,
            size: file.size,
            status: attachmentAccess(
              { db: ctx.db, agentId: agent.id, mail, now: ctx.now },
              file,
            ).status,
          })),
        },
      },
      message_id: "A23",
    };
  },
};
