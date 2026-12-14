// get_attachment and the rules for received files, through the common flow.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  approvalHarness,
  onlyApprovalId,
  requestIdOf,
} from "../../../test/helpers/approvals";
import { AGENT_OPERATIONS } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { mailRow, userRow } from "../../../test/helpers/rows";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { FILE_LINK_PREFIX, readFileLink } from "../../shared/file-link";
import { AddressId, AttachmentId, newId, randomPart } from "../../shared/ids";
import type { OpResult } from "../../shared/types";
import { findAttachmentRuleFor } from "../../store/attachment-rules";
import type { Db } from "../../store/db";
import { insertAttachment, insertMail, type MailRow } from "../../store/mails";
import { insertUser } from "../../store/users";
import type { OperationConfig } from "../core/operation";
import type { OperationOutcome } from "../core/run-operation";

const PDF = new TextEncoder().encode("%PDF-1.7 made-up");
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
const EXE = new TextEncoder().encode("MZ made-up");

async function setup(db: Db, config: Partial<OperationConfig> = {}) {
  insertUser(db, userRow());
  const t = await approvalHarness(db, AGENT_OPERATIONS, undefined, undefined, {
    files: env.FILES,
    ...config,
  });
  const created = await t.agentCall("create_address", {
    request_key: "key-address",
  });
  const addressId = z
    .object({ result: z.object({ data: z.object({ address_id: AddressId }) }) })
    .parse(created).result.data.address_id;
  const prefix = `usr_${randomPart(16)}`;
  /** A mail to the agent's address, with files. */
  const mailWith = async (
    files: {
      name: string;
      type: string;
      bytes: Uint8Array;
      /** False for a file kept before v2, not checked yet. */
      checked?: boolean;
      /** The size kept for it, when not the length of its bytes. */
      size?: number;
    }[],
    overrides: Partial<MailRow> = {},
  ) => {
    const mail = mailRow({
      address_id: addressId,
      from_address: "billing@shop.example",
      ...overrides,
    });
    insertMail(db, mail);
    const ids: AttachmentId[] = [];
    for (const file of files) {
      const id = newId(AttachmentId);
      const key = `${prefix}/${mail.id}/${id}`;
      await env.FILES.put(key, file.bytes);
      insertAttachment(db, {
        id,
        mail_id: mail.id,
        name: file.name,
        type: file.type,
        size: file.size ?? file.bytes.length,
        content_key: key,
        blocked: null,
        checked: file.checked ?? true,
      });
      ids.push(id);
    }
    return { mail, ids };
  };
  const get = (attachmentId: AttachmentId, key: string) =>
    t.agentCall("get_attachment", {
      attachment_id: attachmentId,
      request_key: key,
    });
  return { ...t, addressId, mailWith, get };
}

function resultOf(outcome: OperationOutcome): OpResult<unknown> {
  if (outcome.kind !== "result") throw new Error("Expected a result.");
  return outcome.result;
}

function inlineContent(outcome: OperationOutcome): string {
  const file = resultOf(outcome).file;
  if (file === undefined || !("content_base64" in file))
    throw new Error("Expected an inline file.");
  return atob(file.content_base64);
}

const pdf = { name: "invoice.pdf", type: "application/pdf", bytes: PDF };

describe("get_attachment", () => {
  it("asks the user by default, then gives the file in the result once approved", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const { ids } = await t.mailWith([pdf]);
      const id = ids[0] ?? AttachmentId.parse("a_none");
      const first = await t.get(id, "key-get-01");
      const approved = await t.userCall("approve", {
        approval_id: onlyApprovalId(db),
      });
      const again = await t.agentCall("get_attachment", {
        request_id: requestIdOf(first),
      });
      return { first, approved, again };
    });
    expect(outcome.first).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
    expect(outcome.approved).toMatchObject({ result: { status: "ok" } });
    expect(outcome.again).toMatchObject({
      result: {
        status: "ok",
        message_id: "A30",
        data: { name: "invoice.pdf", type: "application/pdf" },
      },
    });
    expect(inlineContent(outcome.again)).toBe("%PDF-1.7 made-up");
  });

  it("gives the file again to a call again only while the agent may still have it", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const { ids } = await t.mailWith([pdf]);
      const id = ids[0] ?? AttachmentId.parse("a_none");
      const first = await t.get(id, "key-again-0001");
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      const recall = { request_id: requestIdOf(first) };
      const given = await t.agentCall("get_attachment", recall);
      const repeated = await t.get(id, "key-again-0001");
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "attachment",
        action: "set",
        value: { sender: "billing@shop.example", mode: "withhold" },
      });
      return {
        given,
        repeated,
        recalledAfter: await t.agentCall("get_attachment", recall),
        repeatedAfter: await t.get(id, "key-again-0001"),
      };
    });
    expect(inlineContent(outcome.given)).toBe("%PDF-1.7 made-up");
    expect(inlineContent(outcome.repeated)).toBe("%PDF-1.7 made-up");
    for (const after of [outcome.recalledAfter, outcome.repeatedAfter]) {
      expect(resultOf(after)).toEqual({
        status: "not_found",
        message_id: "A07",
      });
    }
  });

  it("checks a file kept before v2 when it is first asked for", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "attachment",
        action: "set",
        value: { sender: "@shop.example", mode: "provide" },
      });
      const old = await t.mailWith([
        { ...pdf, checked: false },
        {
          name: "report.pdf",
          type: "application/pdf",
          bytes: EXE,
          checked: false,
        },
      ]);
      const [genuine, renamed] = old.ids;
      if (genuine === undefined || renamed === undefined)
        throw new Error("Expected two files.");
      const given = await t.get(genuine, "key-old-0001");
      const withheld = await t.get(renamed, "key-old-0002");
      const rows = db.all(
        z.object({ blocked: z.string().nullable(), checked: z.number() }),
        "SELECT blocked, checked FROM attachments ORDER BY name",
      );
      return { given, withheld, rows };
    });
    expect(inlineContent(outcome.given)).toBe("%PDF-1.7 made-up");
    expect(outcome.withheld).toMatchObject({
      result: { status: "file_not_allowed", message_id: "A31" },
    });
    expect(outcome.rows).toEqual([
      { blocked: null, checked: 1 },
      { blocked: "executable", checked: 1 },
    ]);
  });

  it("asks once for all files of one mail", async () => {
    const count = await withDb(async (db) => {
      const t = await setup(db);
      const { ids } = await t.mailWith([
        pdf,
        { name: "b.pdf", type: "application/pdf", bytes: PDF },
      ]);
      for (const [i, id] of ids.entries()) await t.get(id, `key-get-${i}`);
      return db.first(
        z.object({ n: z.number() }),
        "SELECT COUNT(*) AS n FROM approval_requests WHERE kind = 'attachment'",
      )?.n;
    });
    expect(count).toBe(1);
  });

  it("gives files of a verified sender the user gives files from, without asking", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "attachment",
        action: "set",
        value: { sender: "@shop.example", mode: "provide" },
      });
      const verified = await t.mailWith([pdf]);
      const unverified = await t.mailWith([pdf], { sender_verified: false });
      const risky = await t.mailWith([pdf], { risk: ["misleading_link"] });
      const archive = await t.mailWith([
        { name: "files.zip", type: "application/zip", bytes: ZIP },
      ]);
      const first = (ids: AttachmentId[]) =>
        ids[0] ?? AttachmentId.parse("a_none");
      return {
        verified: await t.get(first(verified.ids), "key-short-v-0001"),
        unverified: await t.get(first(unverified.ids), "key-short-u-0001"),
        risky: await t.get(first(risky.ids), "key-short-r-0001"),
        archive: await t.get(first(archive.ids), "key-short-z-0001"),
      };
    });
    expect(outcome.verified).toMatchObject({
      result: { status: "ok", message_id: "A23" },
    });
    expect(inlineContent(outcome.verified)).toBe("%PDF-1.7 made-up");
    for (const asked of [outcome.unverified, outcome.risky, outcome.archive])
      expect(asked).toMatchObject({
        result: { status: "waiting_approval" },
      });
  });

  it("withholds files the user withholds, and files that may be harmful under any rule", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "attachment",
        action: "set",
        value: { sender: "billing@shop.example", mode: "withhold" },
      });
      const first = (ids: AttachmentId[]) =>
        ids[0] ?? AttachmentId.parse("a_none");
      const withheldMail = await t.mailWith([pdf]);
      const withheld = await t.get(first(withheldMail.ids), "key-short-w-0001");
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "attachment",
        action: "set",
        value: { sender: "billing@shop.example", mode: "provide" },
      });
      const harmfulMail = await t.mailWith([
        { name: "setup.exe", type: "application/octet-stream", bytes: EXE },
      ]);
      const harmful = await t.get(first(harmfulMail.ids), "key-short-h-0001");
      return { withheld, harmful };
    });
    expect(outcome.withheld).toMatchObject({
      result: { status: "file_not_allowed", message_id: "A32" },
    });
    expect(outcome.harmful).toMatchObject({
      result: { status: "file_not_allowed", message_id: "A31" },
    });
  });

  it("gives files from the sender without asking after the user chooses so when approving", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const first = await t.mailWith([pdf]);
      await t.get(
        first.ids[0] ?? AttachmentId.parse("a_none"),
        "key-short-1-0001",
      );
      const listed = await t.userCall("list_approvals", {});
      await t.userCall("approve", {
        approval_id: onlyApprovalId(db),
        allow_sender: true,
      });
      const next = await t.mailWith([pdf]);
      return {
        listed,
        rule: findAttachmentRuleFor(db, t.agent.id, "billing@shop.example"),
        next: await t.get(
          next.ids[0] ?? AttachmentId.parse("a_none"),
          "key-short-2-0001",
        ),
      };
    });
    expect(outcome.listed).toMatchObject({
      result: {
        data: {
          approvals: [
            {
              kind: "attachment",
              sender_verified: true,
              allowable_sender: "billing@shop.example",
              details: [
                { name: "from", value: "billing@shop.example" },
                { name: "subject", value: "Made-up subject" },
                { name: "attachments", value: "invoice.pdf (16 B)" },
              ],
            },
          ],
        },
      },
    });
    expect(outcome.rule?.mode).toBe("provide");
    expect(outcome.next).toMatchObject({ result: { status: "ok" } });
  });

  it("gives a short-lived link when files go as links", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, { attachment_delivery: "url" });
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "attachment",
        action: "set",
        value: { sender: "@shop.example", mode: "provide" },
      });
      const { ids } = await t.mailWith([pdf]);
      return t.get(ids[0] ?? AttachmentId.parse("a_none"), "key-link");
    });
    const result = resultOf(outcome);
    expect(result.message_id).toBe("A33");
    const file = result.file;
    if (file === undefined || !("path" in file))
      throw new Error("Expected a link.");
    expect(file.path.startsWith(FILE_LINK_PREFIX)).toBe(true);
    const link = await readFileLink(
      TEST_ENCRYPTION_KEY,
      file.path.slice(FILE_LINK_PREFIX.length),
      file.expires_at - 1,
    );
    expect(link).toMatchObject({ name: "invoice.pdf" });
  });

  it("does not find a file of mail the agent may not read", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const { ids } = await t.mailWith([pdf], { hidden_from_agents: true });
      return t.get(ids[0] ?? AttachmentId.parse("a_none"), "key-hidden");
    });
    expect(outcome).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
  });

  it("gives nothing once the user rejects", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const { ids } = await t.mailWith([pdf]);
      const first = await t.get(
        ids[0] ?? AttachmentId.parse("a_none"),
        "key-reject",
      );
      await t.userCall("reject", { approval_id: onlyApprovalId(db) });
      return t.agentCall("get_attachment", {
        request_id: requestIdOf(first),
      });
    });
    expect(outcome).toMatchObject({
      result: { status: "rejected", message_id: "A04" },
    });
    expect(resultOf(outcome).file).toBeUndefined();
  });
});

describe("change_permission for received files", () => {
  it("lets an agent withhold at once, and asks the user to give files", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const stricter = await t.agentCall("change_permission", {
        item: "attachment",
        action: "set",
        value: { sender: "@ads.example", mode: "withhold" },
        request_key: "key-perm-1",
      });
      const looser = await t.agentCall("change_permission", {
        item: "attachment",
        action: "set",
        value: { sender: "@shop.example", mode: "provide" },
        request_key: "key-perm-2",
      });
      // Asking for one sender of a withheld domain is looser too.
      const looserSender = await t.agentCall("change_permission", {
        item: "attachment",
        action: "set",
        value: { sender: "promo@ads.example", mode: "ask" },
        request_key: "key-perm-3",
      });
      const permissions = await t.agentCall("get_my_permissions", {});
      return { stricter, looser, looserSender, permissions };
    });
    expect(outcome.stricter).toMatchObject({ result: { status: "ok" } });
    for (const looser of [outcome.looser, outcome.looserSender])
      expect(looser).toMatchObject({
        result: { status: "waiting_approval" },
      });
    expect(outcome.permissions).toMatchObject({
      result: {
        data: {
          permissions: {
            attachment_rules: [{ sender: "@ads.example", mode: "withhold" }],
          },
        },
      },
    });
  });
});

describe("send_mail with a received file", () => {
  it("forwards a file the agent may have, and refuses one it may not", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, {
        emailSender: {
          send: () => Promise.resolve({ kind: "sent", message_id: "<x@y>" }),
        },
      });
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "send_rule",
        action: "add",
        value: { scope: "dedicated", recipient: "@partner.example" },
      });
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "send_attachment",
        action: "set",
        value: { mode: "within_range" },
      });
      const given = await t.mailWith([pdf]);
      await t.userCall("change_agent_permission", {
        agent_id: t.agent.id,
        item: "attachment",
        action: "set",
        value: { sender: "@shop.example", mode: "provide" },
      });
      const asked = await t.mailWith([pdf], { sender_verified: false });
      const renamed = await t.mailWith([
        {
          name: "invoice.pdf",
          type: "application/pdf",
          bytes: EXE,
          checked: false,
        },
      ]);
      const send = (attachmentId: AttachmentId | undefined, key: string) =>
        t.agentCall("send_mail", {
          from_address_id: t.addressId,
          to: ["someone@partner.example"],
          subject: "Invoice",
          body: "Here it is.",
          attachments: [
            { attachment_id: attachmentId ?? AttachmentId.parse("a_none") },
          ],
          request_key: key,
        });
      const forwarded = await send(given.ids[0], "key-send-1");
      const refused = await send(asked.ids[0], "key-send-2");
      const unknown = await send(newId(AttachmentId), "key-send-3");
      const harmful = await send(renamed.ids[0], "key-send-4");
      // Two files that together pass the limit, by the sizes kept for them.
      const big = await t.mailWith([
        { ...pdf, size: 10 * 1024 * 1024 },
        { ...pdf, name: "b.pdf", size: 10 * 1024 * 1024 },
      ]);
      const tooLarge = await t.agentCall("send_mail", {
        from_address_id: t.addressId,
        to: ["someone@partner.example"],
        subject: "Invoices",
        body: "Here they are.",
        attachments: big.ids.map((id) => ({ attachment_id: id })),
        request_key: "key-send-5",
      });
      const names = db.all(
        z.object({ name: z.string(), size: z.number() }),
        "SELECT name, size FROM outgoing_attachments",
      );
      return { forwarded, refused, unknown, harmful, tooLarge, names };
    });
    expect(outcome.forwarded).toMatchObject({ result: { status: "ok" } });
    for (const refused of [outcome.refused, outcome.unknown, outcome.harmful])
      expect(refused).toMatchObject({
        result: { status: "not_found", message_id: "A07" },
      });
    expect(outcome.tooLarge).toMatchObject({
      result: { status: "file_too_large", message_id: "A11" },
    });
    expect(outcome.names).toEqual([{ name: "invoice.pdf", size: PDF.length }]);
  });
});
