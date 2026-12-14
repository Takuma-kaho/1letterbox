// End-to-end integration tests for stage 6: permissions, send rules, outgoing
// mail viewing and oa_ attachment downloads over HTTP, and reply visibility
// outside manual view rules.
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { storeReceivedMailInStore } from "../../src/ops/receive/store-mail";
import { systemClock } from "../../src/shared/clock";
import {
  AddressId,
  MailId,
  OutgoingAttachmentId,
  UserId,
  OutgoingMailId,
  newId,
} from "../../src/shared/ids";
import { SCREEN_API, screenResultSchema } from "../../src/shared/screen-api";
import { outgoingAttachmentKey, putFile } from "../../src/store/files";
import {
  insertOutgoingAttachment,
  insertOutgoingMail,
} from "../../src/store/outgoing-mails";
import {
  ORIGIN,
  addSession,
  callTool,
  toolContentOf,
  withAppDb,
} from "../helpers/app";

const DataEnvelope = z.object({ data: z.unknown() });

function parseScreenData<T extends z.ZodType>(
  operation: keyof typeof SCREEN_API,
  schema: T,
  json: unknown,
): z.infer<T> {
  screenResultSchema(operation).parse(json);
  return schema.parse(DataEnvelope.parse(json).data);
}

async function screenOp<Name extends keyof typeof SCREEN_API>(
  cookie: string,
  operation: Name,
  input: unknown,
) {
  return exports.default.fetch(`${ORIGIN}/api/ops/${operation}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `__Host-session=${cookie}`,
      Origin: ORIGIN,
    },
    body: JSON.stringify(input),
  });
}

function toBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

describe("Stage 6 end-to-end (sending permissions, sent mails, oa_ download, reply visibility)", () => {
  it("configures send permissions, exposes them via MCP, views sent mail + oa_ download, and grants reply visibility", async () => {
    const cookie = await addSession();

    // 1. Register agent and issue a dedicated address over /mcp.
    const regRes = await screenOp(cookie, "register_agent", {
      name: "Muse-Stage6",
    });
    expect(regRes.status).toBe(200);
    const reg = parseScreenData(
      "register_agent",
      SCREEN_API.register_agent.output,
      await regRes.json(),
    );

    const created = z
      .object({
        status: z.literal("ok"),
        address_id: AddressId,
        address: z.string(),
      })
      .parse(
        toolContentOf(
          await callTool(reg.key, "create_address", {
            service: "Partner",
            request_key: "st6-create-01",
          }),
        ).structured,
      );

    // 2. Configure dedicated send rule, daily limit, and attachment mode on S03.
    const addRuleRes = await screenOp(cookie, "change_agent_permission", {
      agent_id: reg.agent_id,
      item: "send_rule",
      action: "add",
      value: { scope: "dedicated", recipient: "@partner.example" },
    });
    expect(addRuleRes.status).toBe(200);
    const addedRuleId = parseScreenData(
      "change_agent_permission",
      SCREEN_API.change_agent_permission.output,
      await addRuleRes.json(),
    )?.rule_id;
    expect(addedRuleId).toMatch(/^sr_/);

    expect(
      (
        await screenOp(cookie, "change_agent_permission", {
          agent_id: reg.agent_id,
          item: "daily_send_limit",
          action: "set",
          value: { limit: 40 },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await screenOp(cookie, "change_agent_permission", {
          agent_id: reg.agent_id,
          item: "send_attachment",
          action: "set",
          value: { mode: "within_range" },
        })
      ).status,
    ).toBe(200);

    // 3. Agent inspects its permissions via get_my_permissions and narrows them via change_permission.
    const perms = z
      .object({
        status: z.literal("ok"),
        permissions: z.object({
          view_rules: z.array(z.object({ rule_id: z.string() })),
          daily_send_limit: z.number(),
          send_attachment: z.string(),
          send_rules: z.object({
            dedicated: z.array(
              z.object({ rule_id: z.string(), recipient: z.string() }),
            ),
          }),
        }),
      })
      .parse(
        toolContentOf(await callTool(reg.key, "get_my_permissions", {}))
          .structured,
      );
    expect(perms.permissions.daily_send_limit).toBe(40);
    expect(perms.permissions.send_attachment).toBe("within_range");
    expect(perms.permissions.send_rules.dedicated).toEqual([
      { rule_id: addedRuleId, recipient: "@partner.example" },
    ]);

    // Agent removes its own view rule so normal incoming mail is outside view_rules,
    // and narrows daily_send_limit down to 15.
    const viewRuleId = perms.permissions.view_rules[0]?.rule_id;
    if (viewRuleId === undefined) throw new Error("expected issued view rule");
    expect(
      toolContentOf(
        await callTool(reg.key, "change_permission", {
          item: "view_rule",
          action: "remove",
          value: { rule_id: viewRuleId },
          request_key: "st6-rm-vr-01",
        }),
      ).structured,
    ).toMatchObject({ status: "ok" });
    expect(
      toolContentOf(
        await callTool(reg.key, "change_permission", {
          item: "daily_send_limit",
          action: "set",
          value: { limit: 15 },
          request_key: "st6-limit-01",
        }),
      ).structured,
    ).toMatchObject({ status: "ok" });

    // 4. Store a sent outgoing mail + R2 attachment, verify Sent tab + oa_ download.
    const now = systemClock.now();
    const outId = newId(OutgoingMailId);
    const oaId = newId(OutgoingAttachmentId);
    const oaKey = outgoingAttachmentKey(newId(UserId), outId, oaId);
    await putFile(env.FILES, oaKey, toBuffer("stage 6 attachment bytes"));
    await withAppDb((db) => {
      insertOutgoingMail(db, {
        id: outId,
        agent_id: reg.agent_id,
        from_address_id: created.address_id,
        to: ["alice@partner.example"],
        cc: ["ops@partner.example"],
        recipient_count: 2,
        subject: "Project proposal",
        body: "Please review the attached proposal.",
        message_id: "<proposal-1@agent.example.com>",
        reply_to_mail_id: null,
        status: "sent",
        created_at: now - 5_000,
        sent_at: now - 4_000,
        delete_at: null,
      });
      insertOutgoingAttachment(db, {
        id: oaId,
        outgoing_mail_id: outId,
        name: "proposal.txt",
        type: "text/plain",
        size: 24,
        content_key: oaKey,
      });
    });

    const sentRes = await screenOp(cookie, "list_all_mails", { tab: "sent" });
    expect(sentRes.status).toBe(200);
    const sentList = parseScreenData(
      "list_all_mails",
      SCREEN_API.list_all_mails.output,
      await sentRes.json(),
    );
    expect(sentList.mails).toHaveLength(1);
    expect(sentList.mails[0]?.mail_id).toBe(outId);

    const readSentRes = await screenOp(cookie, "read_any_mail", {
      mail_id: outId,
    });
    expect(readSentRes.status).toBe(200);
    const readSent = parseScreenData(
      "read_any_mail",
      SCREEN_API.read_any_mail.output,
      await readSentRes.json(),
    );
    expect(readSent.direction).toBe("sent");
    expect(readSent.attachments[0]?.download_path).toBe(
      `/api/attachments/${oaId}`,
    );

    const download = await exports.default.fetch(
      `${ORIGIN}/api/attachments/${oaId}`,
      { headers: { Cookie: `__Host-session=${cookie}` } },
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Disposition")).toContain(
      "attachment;",
    );
    expect(download.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox",
    );
    expect(await download.text()).toBe("stage 6 attachment bytes");

    // 5. Store a reply referencing the sent Message-ID AND an unrelated mail.
    const replyMailId = newId(MailId);
    const unrelatedMailId = newId(MailId);
    await withAppDb((db) => {
      storeReceivedMailInStore(
        { db, clock: { now: () => now } },
        {
          job: {
            mail_id: replyMailId,
            address_id: created.address_id,
            raw_key: `u/${replyMailId}/raw`,
            received_at: now - 1_000,
            stage: "store",
            sender_verified: true,
          },
          from: "alice@partner.example",
          subject: "Re: Project proposal",
          agent_text: "Approved! Let's proceed.",
          message_id: "<reply-1@partner.example>",
          in_reply_to: "<proposal-1@agent.example.com>",
          references: ["<proposal-1@agent.example.com>"],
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
      storeReceivedMailInStore(
        { db, clock: { now: () => now } },
        {
          job: {
            mail_id: unrelatedMailId,
            address_id: created.address_id,
            raw_key: `u/${unrelatedMailId}/raw`,
            received_at: now - 500,
            stage: "store",
            sender_verified: true,
          },
          from: "stranger@other.example",
          subject: "Cold pitch",
          agent_text: "Unrelated message",
          message_id: "<cold-1@other.example>",
          in_reply_to: null,
          references: [],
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
    });

    // 6. Agent sees the reply via /mcp list_mails & read_mail despite having zero view_rules,
    //    and cannot see the unrelated mail.
    const listed = z
      .object({
        status: z.literal("ok"),
        mails: z.array(z.object({ mail_id: MailId })),
      })
      .parse(
        toolContentOf(await callTool(reg.key, "list_mails", {})).structured,
      );
    expect(listed.mails.map((m) => m.mail_id)).toEqual([replyMailId]);

    const readReply = toolContentOf(
      await callTool(reg.key, "read_mail", { mail_id: replyMailId }),
    ).structured;
    expect(readReply).toMatchObject({
      status: "ok",
      mail_id: replyMailId,
      mail_content: { text: "Approved! Let's proceed." },
    });

    const readUnrelated = toolContentOf(
      await callTool(reg.key, "read_mail", { mail_id: unrelatedMailId }),
    ).structured;
    expect(readUnrelated).toMatchObject({ status: "not_found" });
  });
});
