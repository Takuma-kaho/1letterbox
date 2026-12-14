// export_data: one zip with the user's data, opened only with the password.
import { env } from "cloudflare:workers";
import {
  BlobWriter,
  TextWriter,
  Uint8ArrayReader,
  ZipReader,
  type Entry,
} from "@zip.js/zip.js/lib/zip-core-custom.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { approvalHarness, ownAddress } from "../../../test/helpers/approvals";
import { putCode } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { addressRow, mailRow, userRow } from "../../../test/helpers/rows";
import {
  AttachmentId,
  MailConnectionId,
  newId,
  randomPart,
} from "../../shared/ids";
import { insertAddress } from "../../store/addresses";
import type { Db } from "../../store/db";
import { insertMailConnection } from "../../store/mail-connections";
import { insertAttachment, insertMail } from "../../store/mails";
import { insertUser } from "../../store/users";
import {
  buildExport,
  exportData,
  exportFileName,
  exportInStore,
  safeFileName,
} from "./export-data";

const PASSWORD = "correct horse battery";

async function bytesOf(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function entriesOf(bytes: Uint8Array, password: string) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { password });
  const entries = await reader.getEntries();
  const byName = new Map<string, Entry>(entries.map((e) => [e.filename, e]));
  async function text(name: string): Promise<string> {
    const entry = byName.get(name);
    if (entry === undefined || entry.directory)
      throw new Error(`No file ${name} in the zip.`);
    return entry.getData(new TextWriter());
  }
  return { names: [...byName.keys()], byName, text };
}

/** A user with one mail, its attachment, a code, and a connected personal address. */
async function seed(db: Db, prefix: string) {
  insertUser(db, userRow());
  const t = await approvalHarness(db, [exportData], undefined, undefined, {
    files: env.FILES,
  });
  const addressId = ownAddress(db, t.agent.id);
  const mail = mailRow({ address_id: addressId, raw_key: `${prefix}/m/raw` });
  insertMail(db, mail);
  await env.FILES.put(mail.raw_key, "From: news@example.net\r\n\r\nraw body");
  const attachmentId = newId(AttachmentId);
  insertAttachment(db, {
    id: attachmentId,
    mail_id: mail.id,
    name: "../../outside/invoice.pdf",
    type: "application/pdf",
    size: 3,
    content_key: `${prefix}/m/${attachmentId}`,
    blocked: null,
    checked: true,
  });
  await env.FILES.put(`${prefix}/m/${attachmentId}`, "pdf");
  await putCode(db, {
    addressId,
    value: "987654",
    from: "no-reply@example.com",
    verified: true,
    receivedAt: t.clock.now(),
    kind: "code",
  });
  const personal = addressRow({
    address: `me${randomPart(6)}@personal.example`,
    kind: "personal",
  });
  insertAddress(db, personal);
  insertMailConnection(db, {
    id: newId(MailConnectionId),
    address_id: personal.id,
    mail_service: "gmail",
    forward_address: "fwd-secret-address@agent.example.com",
    confirm_code: null,
    status: "connected",
    last_received_at: null,
    send_method: "gmail_api",
    send_secret: new Uint8Array([1, 2, 3]).buffer,
    send_account: "me@personal.example",
    send_status: "connected",
    created_at: 1,
  });
  return { t, mail, attachmentId };
}

const Rows = z.array(z.record(z.string(), z.unknown()));

describe("export_data", () => {
  it("puts the tables and files in a zip that opens only with the password, without codes or secrets", async () => {
    const prefix = `usr_${randomPart(16)}`;
    const outcome = await withDb(async (db) => {
      const { t, mail, attachmentId } = await seed(db, prefix);
      const result = await exportInStore(t.deps, {
        ...t.login,
        input: { password: PASSWORD },
      });
      if (result.kind !== "file") throw new Error("Expected a file.");
      return {
        name: result.name,
        bytes: await bytesOf(result.stream),
        mail,
        attachmentId,
        now: t.clock.now(),
      };
    });
    expect(outcome.name).toBe(exportFileName(outcome.now));
    const zip = await entriesOf(outcome.bytes, PASSWORD);
    expect(zip.names).toContain("manifest.json");
    expect(zip.names).toContain(`mails/${outcome.mail.id}.eml`);
    // A name cannot reach outside its folder when the zip is opened.
    expect(zip.names).toContain(
      `attachments/${outcome.attachmentId}/__.._outside_invoice.pdf`,
    );
    expect(zip.names.some((n) => n.includes("codes"))).toBe(false);
    expect(zip.names.some((n) => n.includes("sessions"))).toBe(false);
    expect(zip.names.some((n) => n.includes("agent_credentials"))).toBe(false);
    expect(zip.names.some((n) => n.includes("notification_targets"))).toBe(
      false,
    );
    expect(zip.byName.get("manifest.json")?.encrypted).toBe(true);

    expect(await zip.text(`mails/${outcome.mail.id}.eml`)).toContain(
      "raw body",
    );
    const mails = Rows.parse(JSON.parse(await zip.text("data/mails.json")));
    // The code's mail is there as a mail, but the code itself is not.
    expect(mails.map((m) => m.id)).toContain(outcome.mail.id);
    expect(mails).toHaveLength(2);
    const connections = Rows.parse(
      JSON.parse(await zip.text("data/mail_connections.json")),
    );
    expect(connections).toHaveLength(1);
    expect(connections[0]).not.toHaveProperty("forward_address");
    expect(connections[0]).not.toHaveProperty("send_secret");
    expect(connections[0]).not.toHaveProperty("confirm_code");
    expect(connections[0]).toMatchObject({
      send_account: "me@personal.example",
    });
    const manifest = z
      .object({
        version: z.literal(1),
        counts: z.record(z.string(), z.number()),
      })
      .parse(JSON.parse(await zip.text("manifest.json")));
    expect(manifest.counts).toMatchObject({
      mails: 2,
      attachments: 1,
      files: 2,
    });

    // With another password, nothing can be read.
    const wrong = await entriesOf(outcome.bytes, "another password!");
    const entry = wrong.byName.get("manifest.json");
    if (entry === undefined || entry.directory)
      throw new Error("No manifest in the zip.");
    await expect(entry.getData(new BlobWriter())).rejects.toThrow();
  });

  it("refuses a short password and makes no file", async () => {
    const outcome = await withDb(async (db) => {
      const { t } = await seed(db, `usr_${randomPart(16)}`);
      return exportInStore(t.deps, {
        ...t.login,
        input: { password: "short" },
      });
    });
    expect(outcome).toMatchObject({
      kind: "result",
      result: { status: "invalid_input" },
    });
  });

  it("records the export in the history, without the password", async () => {
    const logs = await withDb(async (db) => {
      const { t } = await seed(db, `usr_${randomPart(16)}`);
      const result = await exportInStore(t.deps, {
        ...t.login,
        input: { password: PASSWORD },
      });
      if (result.kind === "file") await result.stream.cancel();
      return db.all(
        z.object({ action: z.string(), result: z.string() }),
        "SELECT action, result FROM audit_logs",
      );
    });
    expect(logs).toEqual([{ action: "data_exported", result: "ok" }]);
    expect(JSON.stringify(logs)).not.toContain(PASSWORD);
  });

  it("is not a tool an agent can call", async () => {
    const outcome = await withDb(async (db) => {
      const { t } = await seed(db, `usr_${randomPart(16)}`);
      return t.agentCall("export_data", { password: PASSWORD });
    });
    expect(outcome).toMatchObject({ result: { status: "not_available" } });
  });

  it("ends the file with an error when a file cannot be read, so a broken file is not saved as whole", async () => {
    const read = await withDb(async (db) => {
      await seed(db, `usr_${randomPart(16)}`);
      const stream = buildExport({
        db,
        files: { get: () => Promise.reject(new Error("R2 is down")) },
        now: 1_000,
        password: PASSWORD,
      });
      return bytesOf(stream).then(
        () => "whole",
        () => "error",
      );
    });
    expect(read).toBe("error");
  });
});

describe("safeFileName", () => {
  it("keeps a name inside its folder", () => {
    expect(safeFileName("../a/b\\c.txt")).toBe("__a_b_c.txt");
    expect(safeFileName("..hidden")).toBe("_hidden");
    expect(safeFileName("  ")).toBe("attachment");
    expect(safeFileName("bad\u0000name.pdf")).toBe("bad_name.pdf");
    expect(safeFileName("請求書.pdf")).toBe("請求書.pdf");
  });
});
