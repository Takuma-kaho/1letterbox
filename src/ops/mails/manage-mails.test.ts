import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { codeSetup } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import {
  TEST_ADDRESS_DOMAIN,
  TEST_ENCRYPTION_KEY,
} from "../../../test/helpers/executor";
import { mailRow, userRow } from "../../../test/helpers/rows";
import { FakeWaiter } from "../../../test/helpers/waiter";
import { sha256Hex } from "../../shared/crypto";
import {
  ApprovalId,
  CodeId,
  OutgoingAttachmentId,
  UserId,
  OutgoingMailId,
  SessionId,
  newId,
} from "../../shared/ids";
import { SCREEN_API, screenResultSchema } from "../../shared/screen-api";
import { insertApproval } from "../../store/approval-requests";
import { insertCode, listCodesByMail } from "../../store/codes";
import { outgoingAttachmentKey, putFile } from "../../store/files";
import { findMail, insertMail } from "../../store/mails";
import {
  insertOutgoingAttachment,
  insertOutgoingMail,
} from "../../store/outgoing-mails";
import { listServiceDomains } from "../../store/services";
import { insertSession } from "../../store/sessions";
import { insertUser } from "../../store/users";
import { RateLimiter } from "../core/rate-limiter";
import { OPERATIONS } from "../core/registry";
import { executeOperation } from "../core/run-operation";
import { findAttachmentForSessionInStore } from "./manage-mails";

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

  it("lists and reads outgoing mails on Sent and All tabs and authorizes oa_ attachment downloads", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const token = "user-sent-mail-session";
      insertSession(db, {
        id: newId(SessionId),
        token_hash: await sha256Hex(token),
        device_name: "Test browser",
        last_used_at: t.clock.now(),
        expires_at: t.clock.now() + 60_000,
      });

      const incoming = mailRow({
        address_id: t.addressId,
        from_address: "alice@example.com",
        subject: "Incoming hello",
        received_at: 4_000,
      });
      insertMail(db, incoming);

      const outId = newId(OutgoingMailId);
      const oaId = newId(OutgoingAttachmentId);
      const oaKey = outgoingAttachmentKey(newId(UserId), outId, oaId);
      insertOutgoingMail(db, {
        id: outId,
        agent_id: t.agent.id,
        from_address_id: t.addressId,
        to: ["alice@example.com"],
        cc: ["bob@example.com"],
        recipient_count: 2,
        subject: "Re: Incoming hello",
        body: "Sent reply body.",
        message_id: "<out-1@agent.example.com>",
        reply_to_mail_id: incoming.id,
        status: "sent",
        created_at: 5_000,
        sent_at: 5_500,
        delete_at: null,
      });
      insertOutgoingAttachment(db, {
        id: oaId,
        outgoing_mail_id: outId,
        name: "summary.txt",
        type: "text/plain",
        size: 12,
        content_key: oaKey,
      });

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

      const sentList = await call("list_all_mails", { tab: "sent" });
      if (sentList.kind !== "result") throw new Error("expected sent list");
      screenResultSchema("list_all_mails").parse(sentList.result);
      const sentData = SCREEN_API.list_all_mails.output.parse(
        sentList.result.data,
      );
      expect(sentData.mails).toHaveLength(1);
      expect(sentData.mails[0]).toMatchObject({
        mail_id: outId,
        direction: "sent",
        to: "alice@example.com",
        cc: ["bob@example.com"],
        outgoing_status: "sent",
        has_attachments: true,
      });

      // All tab merges outgoing and received chronologically (newest first).
      const allList = await call("list_all_mails", { tab: "all" });
      if (allList.kind !== "result") throw new Error("expected all list");
      const allIds = SCREEN_API.list_all_mails.output
        .parse(allList.result.data)
        .mails.map((m) => m.mail_id);
      expect(allIds).toEqual([outId, incoming.id]);

      // read_any_mail reads OutgoingMailId and returns oa_ download path.
      const readSent = await call("read_any_mail", { mail_id: outId });
      if (readSent.kind !== "result") throw new Error("expected read sent");
      screenResultSchema("read_any_mail").parse(readSent.result);
      const readData = SCREEN_API.read_any_mail.output.parse(
        readSent.result.data,
      );
      expect(readData.direction).toBe("sent");
      expect(readData.text).toBe("Sent reply body.");
      expect(readData.attachments).toEqual([
        {
          attachment_id: oaId,
          name: "summary.txt",
          type: "text/plain",
          size: 12,
          download_path: `/api/attachments/${oaId}`,
        },
      ]);

      // Outgoing attachment lookup succeeds with a valid session cookie.
      const lookup = await findAttachmentForSessionInStore(
        { db, clock: t.clock },
        { session_token: token, attachment_id: oaId },
      );
      expect(lookup).toEqual({
        kind: "ok",
        attachment: {
          name: "summary.txt",
          type: "text/plain",
          content_key: oaKey,
        },
      });
    });
  });

  it("tracks read state on open, lists Needs Action mails with pending approvals, toggles hidden_from_agents, and supports undoable delete/restore", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const token = "user-mailbox-ops-session";
      insertSession(db, {
        id: newId(SessionId),
        token_hash: await sha256Hex(token),
        device_name: "Test browser",
        last_used_at: t.clock.now(),
        expires_at: t.clock.now() + 60_000,
      });

      const codeMail = mailRow({
        address_id: t.addressId,
        from_address: "noreply@example.com",
        subject: "Verify your sign-in",
        kind: "auth",
        received_at: 8_000,
      });
      insertMail(db, codeMail);
      const codeId = newId(CodeId);
      insertCode(db, {
        id: codeId,
        mail_id: codeMail.id,
        address_id: t.addressId,
        service_id: t.serviceId,
        kind: "code",
        value: new ArrayBuffer(8),
        status: "pending",
        received_at: 8_000,
        expires_at: t.clock.now() + 600_000,
      });
      const codeApprovalId = newId(ApprovalId);
      insertApproval(db, {
        id: codeApprovalId,
        agent_id: t.agent.id,
        kind: "code",
        target_id: codeId,
        operation: "get_code",
        operation_input: null,
        status: "pending",
        created_at: t.clock.now(),
        expires_at: t.clock.now() + 600_000,
        decided_at: null,
      });

      const waitingOutId = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: waitingOutId,
        agent_id: t.agent.id,
        from_address_id: t.addressId,
        to: ["partner@outside.example"],
        cc: [],
        recipient_count: 1,
        subject: "Waiting send approval",
        body: "Please approve.",
        message_id: "<waiting@agent.example.com>",
        reply_to_mail_id: null,
        status: "waiting",
        created_at: 9_000,
        sent_at: null,
        delete_at: null,
      });
      const sendApprovalId = newId(ApprovalId);
      insertApproval(db, {
        id: sendApprovalId,
        agent_id: t.agent.id,
        kind: "send",
        target_id: waitingOutId,
        operation: null,
        operation_input: null,
        status: "pending",
        created_at: t.clock.now(),
        expires_at: t.clock.now() + 600_000,
        decided_at: null,
      });

      const sentOutId = newId(OutgoingMailId);
      insertOutgoingMail(db, {
        id: sentOutId,
        agent_id: t.agent.id,
        from_address_id: t.addressId,
        to: ["done@example.com"],
        cc: [],
        recipient_count: 1,
        subject: "Already sent",
        body: "Done.",
        message_id: "<done@agent.example.com>",
        reply_to_mail_id: null,
        status: "sent",
        created_at: 7_000,
        sent_at: 7_500,
        delete_at: null,
      });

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

      // Action tab lists both pending-send outgoing mail and pending-code received mail.
      const actionRes = await call("list_all_mails", { tab: "action" });
      if (actionRes.kind !== "result") throw new Error("expected action list");
      const actionItems = SCREEN_API.list_all_mails.output.parse(
        actionRes.result.data,
      ).mails;
      expect(actionItems.map((m) => m.mail_id)).toEqual([
        waitingOutId,
        codeMail.id,
      ]);
      expect(actionItems[0]?.has_pending_approval).toBe(true);
      expect(actionItems[1]?.has_pending_approval).toBe(true);
      expect(actionItems[1]?.is_read).toBe(false);

      // Opening the received mail marks it read and returns its pending_approval.
      const readCode = await call("read_any_mail", { mail_id: codeMail.id });
      if (readCode.kind !== "result") throw new Error("expected read code");
      const readCodeData = SCREEN_API.read_any_mail.output.parse(
        readCode.result.data,
      );
      expect(readCodeData.is_read).toBe(true);
      expect(readCodeData.pending_approval?.approval_id).toBe(codeApprovalId);
      expect(findMail(db, codeMail.id)?.owner_read_at).not.toBeNull();

      // Opening the waiting outgoing mail returns its pending send approval.
      const readSend = await call("read_any_mail", { mail_id: waitingOutId });
      if (readSend.kind !== "result") throw new Error("expected read send");
      const readSendData = SCREEN_API.read_any_mail.output.parse(
        readSend.result.data,
      );
      expect(readSendData.pending_approval?.approval_id).toBe(sendApprovalId);

      // set_mail_hidden toggles hidden_from_agents.
      const hiddenOn = await call("set_mail_hidden", {
        mail_id: codeMail.id,
        hidden: true,
      });
      expect(hiddenOn).toMatchObject({ result: { status: "ok" } });
      expect(findMail(db, codeMail.id)?.hidden_from_agents).toBe(true);

      // delete_mail soft-deletes received and non-waiting outgoing mails (with restore_mail undo),
      // while refusing to delete a waiting outgoing mail.
      const denyWaiting = await call("delete_mail", { mail_id: waitingOutId });
      expect(denyWaiting).toMatchObject({ result: { status: "not_found" } });

      const delSent = await call("delete_mail", { mail_id: sentOutId });
      expect(delSent).toMatchObject({
        result: { status: "ok", message_id: "I12" },
      });
      const sentAfterDel = await call("list_all_mails", { tab: "sent" });
      if (sentAfterDel.kind !== "result") throw new Error("expected sent list");
      expect(
        SCREEN_API.list_all_mails.output
          .parse(sentAfterDel.result.data)
          .mails.map((m) => m.mail_id),
      ).toEqual([waitingOutId]);

      // The trash tab lists the deleted mail, and it still opens there.
      const trashIds = async () => {
        const res = await call("list_all_mails", { tab: "trash" });
        if (res.kind !== "result") throw new Error("expected trash list");
        return SCREEN_API.list_all_mails.output
          .parse(res.result.data)
          .mails.map((m) => m.mail_id);
      };
      expect(await trashIds()).toEqual([sentOutId]);
      const openDeleted = await call("read_any_mail", { mail_id: sentOutId });
      expect(openDeleted).toMatchObject({ result: { status: "ok" } });

      const restoredSent = await call("restore_mail", { mail_id: sentOutId });
      expect(restoredSent).toMatchObject({
        result: { status: "ok", message_id: "I21" },
      });
      expect(await trashIds()).toEqual([]);

      const delRec = await call("delete_mail", { mail_id: codeMail.id });
      expect(delRec).toMatchObject({
        result: { status: "ok", message_id: "I12" },
      });
      expect(findMail(db, codeMail.id)?.status).toBe("discarded");
      expect(await trashIds()).toEqual([codeMail.id]);
      const restoreRec = await call("restore_mail", { mail_id: codeMail.id });
      expect(restoreRec).toMatchObject({
        result: { status: "ok", message_id: "I21" },
      });
      expect(findMail(db, codeMail.id)?.status).toBe("normal");
    });
  });

  it("refuses agent callers on human-only mail and quarantine operations", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const ops = [
        "list_all_mails",
        "read_any_mail",
        "delete_mail",
        "restore_mail",
        "set_mail_hidden",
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
