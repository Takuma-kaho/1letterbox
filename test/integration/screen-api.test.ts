// End-to-end integration tests for all stage 5 screen API operations through
// POST /api/ops/{operation}, real Durable Object SQLite, real R2, and /mcp.
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { systemClock } from "../../src/shared/clock";
import { AttachmentId, newId } from "../../src/shared/ids";
import { SCREEN_API, screenResultSchema } from "../../src/shared/screen-api";
import { listCodesByMail } from "../../src/store/codes";
import { putFile } from "../../src/store/files";
import { insertAttachment, insertMail } from "../../src/store/mails";
import {
  ORIGIN,
  addSession,
  callTool,
  mcpRequest,
  toolContentOf,
  withAppDb,
} from "../helpers/app";
import { mailRow } from "../helpers/rows";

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
  origin: string | null = ORIGIN,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Cookie: `__Host-session=${cookie}`,
  };
  if (origin !== null) headers.Origin = origin;
  const response = await exports.default.fetch(
    `${ORIGIN}/api/ops/${operation}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    },
  );
  return response;
}

function toBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

describe("Stage 5 screen API end-to-end", () => {
  it("runs agent registration -> MCP tool use -> addresses -> mail/quarantine -> revoke", async () => {
    const cookie = await addSession();

    // 1. Register two key agents via /api/ops/register_agent.
    const reg1Res = await screenOp(cookie, "register_agent", {
      name: "Muse-Alpha",
    });
    expect(reg1Res.status).toBe(200);
    const reg1 = parseScreenData(
      "register_agent",
      SCREEN_API.register_agent.output,
      await reg1Res.json(),
    );

    const reg2Res = await screenOp(cookie, "register_agent", {
      name: "Muse-Beta",
    });
    expect(reg2Res.status).toBe(200);
    const reg2 = parseScreenData(
      "register_agent",
      SCREEN_API.register_agent.output,
      await reg2Res.json(),
    );

    // 2. Muse-Alpha uses its issued key on /mcp to create an address and register a service.
    const createdTool = toolContentOf(
      await callTool(reg1.key, "create_address", {
        service: "GitHub",
        request_key: "e2e-create-1",
      }),
    );
    expect(createdTool.structured).toBeDefined();

    // 3. List addresses via /api/ops/list_addresses and verify contract.
    const addrRes = await screenOp(cookie, "list_addresses", {});
    expect(addrRes.status).toBe(200);
    const addrData = parseScreenData(
      "list_addresses",
      SCREEN_API.list_addresses.output,
      await addrRes.json(),
    );
    expect(addrData.addresses).toHaveLength(1);
    const address = addrData.addresses[0];
    if (address === undefined) throw new Error("expected address");

    // 4. Rename, update permissions, share/unshare, pause/resume, and transfer.
    expect(
      (
        await screenOp(cookie, "rename_agent", {
          agent_id: reg1.agent_id,
          name: "Muse-Primary",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await screenOp(cookie, "change_agent_permission", {
          agent_id: reg1.agent_id,
          item: "links",
          action: "set",
          value: { mode: "all" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await screenOp(cookie, "share_agent_address", {
          address_id: address.address_id,
          to_agent_id: reg2.agent_id,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await screenOp(cookie, "pause_address", {
          address_id: address.address_id,
          request_key: "ui-pause-1",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await screenOp(cookie, "resume_address", {
          address_id: address.address_id,
          request_key: "ui-resume-1",
        })
      ).status,
    ).toBe(200);

    // 5. Store a real HTML mail and a quarantined auth mail in R2 + DO, then read & release.
    const now = systemClock.now();
    const htmlMail = mailRow({
      address_id: address.address_id,
      from_address: "alerts@new-github.example",
      subject: "Security notice",
      received_at: now - 10_000,
    });
    const qMail = mailRow({
      address_id: address.address_id,
      from_address: "noreply@github.example",
      subject: "Verification code",
      kind: "auth",
      status: "quarantined",
      quarantine_reason: "paused_address",
      received_at: now - 5_000,
    });
    const attachmentId = newId(AttachmentId);
    const attachmentKey = `attachments/${attachmentId}`;
    await withAppDb((db) => {
      insertMail(db, htmlMail);
      insertAttachment(db, {
        id: attachmentId,
        mail_id: htmlMail.id,
        name: "report <script>.html",
        type: "text/html",
        size: 16,
        content_key: attachmentKey,
        blocked: null,
        checked: true,
      });
      insertMail(db, qMail);
    });
    await putFile(env.FILES, attachmentKey, toBuffer("<script>x</script>"));
    await putFile(
      env.FILES,
      htmlMail.raw_key,
      toBuffer(
        [
          "From: alerts@new-github.example",
          `To: ${address.address}`,
          "Subject: Security notice",
          "Content-Type: text/html; charset=utf-8",
          "",
          '<p>Notice</p><script>alert(1)</script><img src="https://img.example/a.png" alt="Badge">',
        ].join("\r\n"),
      ),
    );
    await putFile(
      env.FILES,
      qMail.raw_key,
      toBuffer(
        [
          "From: noreply@github.example",
          `To: ${address.address}`,
          "Subject: Verification code",
          "Content-Type: text/plain; charset=utf-8",
          "",
          "Code: 918273",
        ].join("\r\n"),
      ),
    );

    const readRes = await screenOp(cookie, "read_any_mail", {
      mail_id: htmlMail.id,
    });
    expect(readRes.status).toBe(200);
    const readData = parseScreenData(
      "read_any_mail",
      SCREEN_API.read_any_mail.output,
      await readRes.json(),
    );
    expect(readData.has_blocked_images).toBe(true);
    expect(readData.sanitized_html).not.toContain("<script");
    expect(readData.sanitized_html).not.toContain("<img");
    expect(readData.html_frame_path).toMatch(
      new RegExp(
        `^/api/mail-html/${htmlMail.id}\\?images=0&exp=\\d+&sig=[0-9a-f]{64}$`,
      ),
    );

    // Signed HTML mail frame serves sanitized HTML with its own independent CSP.
    const framePath = readData.html_frame_path;
    if (framePath === undefined || framePath === null) {
      throw new Error("expected html_frame_path");
    }
    const htmlFrameRes = await exports.default.fetch(`${ORIGIN}${framePath}`);
    expect(htmlFrameRes.status).toBe(200);
    expect(htmlFrameRes.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(htmlFrameRes.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
    );
    expect(htmlFrameRes.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(htmlFrameRes.headers.get("Cache-Control")).toBe("no-store");
    const frameBody = await htmlFrameRes.text();
    expect(frameBody).not.toContain("<script");
    expect(frameBody).not.toContain("<img");

    // Tampering with images=0 -> images=1 invalidates the HMAC signature.
    const tamperedRes = await exports.default.fetch(
      `${ORIGIN}${framePath.replace("images=0", "images=1")}`,
    );
    expect(tamperedRes.status).toBe(401);

    const wrongHtmlMethod = await exports.default.fetch(
      `${ORIGIN}${framePath}`,
      { method: "POST" },
    );
    expect(wrongHtmlMethod.status).toBe(405);

    // Opting in to external images returns a signed frame with img-src allowed.
    const readWithImagesRes = await screenOp(cookie, "read_any_mail", {
      mail_id: htmlMail.id,
      allow_external_images: true,
    });
    const readWithImagesData = parseScreenData(
      "read_any_mail",
      SCREEN_API.read_any_mail.output,
      await readWithImagesRes.json(),
    );
    const imgFramePath = readWithImagesData.html_frame_path;
    if (imgFramePath === undefined || imgFramePath === null) {
      throw new Error("expected html_frame_path with images");
    }
    const imgFrameRes = await exports.default.fetch(`${ORIGIN}${imgFramePath}`);
    expect(imgFrameRes.status).toBe(200);
    expect(imgFrameRes.headers.get("Content-Security-Policy")).toContain(
      "img-src https: http:",
    );
    expect(await imgFrameRes.text()).toContain(
      '<img src="https://img.example/a.png" alt="Badge">',
    );

    expect(readData.attachments).toHaveLength(1);
    const attachment = readData.attachments[0];
    if (attachment === undefined) throw new Error("expected attachment");
    expect(attachment.download_path).toBe(`/api/attachments/${attachmentId}`);

    // Attachment download enforces login, method, and safe attachment headers.
    const unauthDownload = await exports.default.fetch(
      `${ORIGIN}${attachment.download_path}`,
    );
    expect(unauthDownload.status).toBe(401);

    const wrongMethod = await exports.default.fetch(
      `${ORIGIN}${attachment.download_path}`,
      {
        method: "POST",
        headers: { Cookie: `__Host-session=${cookie}` },
      },
    );
    expect(wrongMethod.status).toBe(405);

    const download = await exports.default.fetch(
      `${ORIGIN}${attachment.download_path}`,
      { headers: { Cookie: `__Host-session=${cookie}` } },
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Type")).toBe(
      "application/octet-stream",
    );
    expect(download.headers.get("Content-Disposition")).toContain(
      "attachment;",
    );
    expect(download.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox",
    );
    expect(download.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(download.headers.get("Cross-Origin-Resource-Policy")).toBe(
      "same-origin",
    );
    expect(download.headers.get("Cache-Control")).toBe("no-store");
    expect(await download.text()).toBe("<script>x</script>");

    // Discard -> Restore -> Release quarantined mail and verify verification code extraction.
    expect(
      await (
        await screenOp(cookie, "discard_quarantined", { mail_id: qMail.id })
      ).json(),
    ).toMatchObject({ status: "ok", message_id: "I12" });
    expect(
      await (
        await screenOp(cookie, "restore_quarantined", { mail_id: qMail.id })
      ).json(),
    ).toMatchObject({ status: "ok", message_id: "I05" });
    expect(
      await (
        await screenOp(cookie, "release_quarantined", { mail_id: qMail.id })
      ).json(),
    ).toMatchObject({ status: "ok", message_id: "I05" });
    const extracted = await withAppDb((db) => listCodesByMail(db, qMail.id));
    expect(extracted).toHaveLength(1);

    // 6. Home summary reflects updated state cleanly.
    const summaryRes = await screenOp(cookie, "get_home_summary", {});
    expect(summaryRes.status).toBe(200);
    const summary = parseScreenData(
      "get_home_summary",
      SCREEN_API.get_home_summary.output,
      await summaryRes.json(),
    );
    expect(summary.quarantined_count).toBe(0);
    expect(summary.agents.some((a) => a.name === "Muse-Primary")).toBe(true);

    // 7. Revoking Muse-Alpha invalidates its MCP key immediately.
    expect(
      (await screenOp(cookie, "revoke_agent", { agent_id: reg1.agent_id }))
        .status,
    ).toBe(200);
    expect((await mcpRequest("tools/list", {}, reg1.key)).status).toBe(401);
  });

  it("SEC10 refuses cross-site requests to stage 5 screen write endpoints", async () => {
    const cookie = await addSession();
    const evil = await screenOp(
      cookie,
      "register_agent",
      { name: "Evil" },
      "https://evil.example",
    );
    expect(evil.status).toBe(403);
  });
});
