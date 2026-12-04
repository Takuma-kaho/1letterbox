import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { codeSetup } from "../../test/helpers/codes";
import { withDb } from "../../test/helpers/db";
import {
  TEST_ADDRESS_DOMAIN,
  TEST_ENCRYPTION_KEY,
} from "../../test/helpers/executor";
import { mailRow, userRow } from "../../test/helpers/rows";
import { FakeWaiter } from "../../test/helpers/waiter";
import { sha256Hex } from "../shared/crypto";
import { CodeId, SessionId, newId } from "../shared/ids";
import { SCREEN_API, screenResultSchema } from "../shared/screen-api";
import { listCodesByMail } from "../store/codes";
import { putFile } from "../store/files";
import { findMail, insertMail } from "../store/mails";
import { listServiceDomains } from "../store/services";
import { insertSession } from "../store/sessions";
import { insertUser } from "../store/users";
import { RateLimiter } from "./rate-limiter";
import { OPERATIONS } from "./registry";
import { executeOperation } from "./run-operation";

const RAW_HTML_MAIL = [
  "From: billing@new-billing.example",
  "To: test@agent.example.com",
  "Subject: Invoice ready",
  "MIME-Version: 1.0",
  'Content-Type: multipart/alternative; boundary="b1"',
  "",
  "--b1",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Plain invoice body.",
  "--b1",
  "Content-Type: text/html; charset=utf-8",
  "",
  '<p>Hello</p><script>alert(1)</script><img src="https://cdn.example/logo.png" alt="Logo">',
  "--b1--",
].join("\r\n");

const RAW_QUARANTINED_CODE_MAIL = [
  "From: noreply@example.com",
  "To: test@agent.example.com",
  "Subject: Your login code",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Your verification code is 482910.",
].join("\r\n");

function toBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

describe("mail and quarantine management operations", () => {
  it("lists mails across tabs/filters, sanitizes R2 HTML (SEC09), and adds candidate service domains", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const token = "user-mail-session-token";
      insertSession(db, {
        id: newId(SessionId),
        token_hash: await sha256Hex(token),
        device_name: "Test browser",
        last_used_at: t.clock.now(),
        expires_at: t.clock.now() + 60_000,
      });

      const htmlMail = mailRow({
        address_id: t.addressId,
        from_address: "billing@new-billing.example",
        subject: "Invoice ready",
        received_at: 5_000,
      });
      insertMail(db, htmlMail);
      await putFile(env.FILES, htmlMail.raw_key, toBuffer(RAW_HTML_MAIL));

      const qMail = mailRow({
        address_id: t.addressId,
        from_address: "noreply@example.com",
        subject: "Your login code",
        kind: "auth",
        status: "quarantined",
        quarantine_reason: "paused_address",
        received_at: 6_000,
      });
      insertMail(db, qMail);
      await putFile(
        env.FILES,
        qMail.raw_key,
        toBuffer(RAW_QUARANTINED_CODE_MAIL),
      );

      const deps = {
        db,
        clock: t.clock,
        rateLimiter: new RateLimiter(t.clock),
        operations: OPERATIONS,
        config: {
          address_domain: TEST_ADDRESS_DOMAIN,
          encryption_key: TEST_ENCRYPTION_KEY,
          files: env.FILES,
        },
        waiter: new FakeWaiter(t.clock),
      };
      const call = (operation: string, input: unknown) =>
        executeOperation(deps, {
          channel: "api",
          session_token: token,
          origin: "https://app.example",
          host_origin: "https://app.example",
          operation,
          input,
        });

      // Inbox lists only normal mail; Quarantine lists only quarantined mail; All lists both.
      const inbox = await call("list_all_mails", {
        tab: "inbox",
        query: "invoice",
      });
      if (inbox.kind !== "result") throw new Error("expected inbox");
      screenResultSchema("list_all_mails").parse(inbox.result);
      expect(
        SCREEN_API.list_all_mails.output
          .parse(inbox.result.data)
          .mails.map((m) => m.mail_id),
      ).toEqual([htmlMail.id]);

      const all = await call("list_all_mails", { tab: "all" });
      if (all.kind !== "result") throw new Error("expected all");
      expect(
        SCREEN_API.list_all_mails.output.parse(all.result.data).mails,
      ).toHaveLength(2);

      // read_any_mail sanitizes HTML and blocks external images by default (SEC09).
      const blocked = await call("read_any_mail", { mail_id: htmlMail.id });
      if (blocked.kind !== "result") throw new Error("expected read result");
      screenResultSchema("read_any_mail").parse(blocked.result);
      const blockedData = SCREEN_API.read_any_mail.output.parse(
        blocked.result.data,
      );
      expect(blockedData.has_blocked_images).toBe(true);
      expect(blockedData.sanitized_html).not.toContain("<script");
      expect(blockedData.sanitized_html).not.toContain("<img");
      expect(blockedData.candidate_services).toEqual([
        { service_id: t.serviceId, name: "Example" },
      ]);

      // Opting into external images allows safe https <img> while still stripping <script>.
      const allowed = await call("read_any_mail", {
        mail_id: htmlMail.id,
        allow_external_images: true,
      });
      if (allowed.kind !== "result") throw new Error("expected allowed read");
      const allowedData = SCREEN_API.read_any_mail.output.parse(
        allowed.result.data,
      );
      expect(allowedData.has_blocked_images).toBe(false);
      expect(allowedData.sanitized_html).toContain(
        '<img src="https://cdn.example/logo.png" alt="Logo">',
      );
      expect(allowedData.sanitized_html).not.toContain("<script");

      // add_service_domain links the sender domain and clears candidate_services.
      const addedDomain = await call("add_service_domain", {
        mail_id: htmlMail.id,
        service_id: t.serviceId,
      });
      expect(addedDomain).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });
      expect(listServiceDomains(db, t.serviceId)).toContain(
        "new-billing.example",
      );
    });
  });

  it("discards, restores, and releases quarantined mail while extracting verification codes on release", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      insertUser(db, userRow());
      const token = "user-quarantine-session";
      insertSession(db, {
        id: newId(SessionId),
        token_hash: await sha256Hex(token),
        device_name: "Test browser",
        last_used_at: t.clock.now(),
        expires_at: t.clock.now() + 60_000,
      });

      const qMail = mailRow({
        address_id: t.addressId,
        from_address: "noreply@example.com",
        subject: "Your login code",
        kind: "auth",
        status: "quarantined",
        quarantine_reason: "paused_address",
        received_at: t.clock.now(),
      });
      insertMail(db, qMail);
      await putFile(
        env.FILES,
        qMail.raw_key,
        toBuffer(RAW_QUARANTINED_CODE_MAIL),
      );

      const deps = {
        db,
        clock: t.clock,
        rateLimiter: new RateLimiter(t.clock),
        operations: OPERATIONS,
        config: {
          address_domain: TEST_ADDRESS_DOMAIN,
          encryption_key: TEST_ENCRYPTION_KEY,
          files: env.FILES,
        },
        waiter: new FakeWaiter(t.clock),
      };
      const call = (operation: string, input: unknown) =>
        executeOperation(deps, {
          channel: "api",
          session_token: token,
          origin: "https://app.example",
          host_origin: "https://app.example",
          operation,
          input,
        });

      const discarded = await call("discard_quarantined", {
        mail_id: qMail.id,
      });
      expect(discarded).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I12" },
      });
      expect(findMail(db, qMail.id)?.status).toBe("discarded");

      const restored = await call("restore_quarantined", { mail_id: qMail.id });
      expect(restored).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });
      expect(findMail(db, qMail.id)?.status).toBe("quarantined");

      expect(listCodesByMail(db, qMail.id)).toHaveLength(0);
      const released = await call("release_quarantined", { mail_id: qMail.id });
      expect(released).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });
      expect(findMail(db, qMail.id)?.status).toBe("normal");
      const codes = listCodesByMail(db, qMail.id);
      expect(codes).toHaveLength(1);
      expect(CodeId.safeParse(codes[0]?.id).success).toBe(true);
      expect(codes[0]?.service_id).toBe(t.serviceId);
    });
  });

  it("refuses agent callers on human-only mail and quarantine operations", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const ops = [
        "list_all_mails",
        "read_any_mail",
        "add_service_domain",
        "release_quarantined",
        "discard_quarantined",
        "restore_quarantined",
      ] as const;
      for (const op of ops) {
        const res = await t.agentCall(op, {});
        expect(res).toMatchObject({ result: { status: "not_available" } });
      }
    });
  });
});
