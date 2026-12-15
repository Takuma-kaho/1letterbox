import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeClock } from "../../../test/helpers/clock";
import { installSendBudget as prepareBudget } from "../../store/send-budget";
import { planLimits as budgetLimits } from "../../shared/contract";
import { withDb } from "../../../test/helpers/db";
import {
  TEST_ADDRESS_DOMAIN,
  TEST_ENCRYPTION_KEY,
} from "../../../test/helpers/executor";
import {
  addressRow,
  agentRow,
  mailRow,
  userRow,
} from "../../../test/helpers/rows";
import { FakeWaiter } from "../../../test/helpers/waiter";
import type {
  EmailSender,
  OutgoingEmailPayload,
  SendMailOutcome,
} from "../../external/email-service";
import {
  OUTGOING_ATTACHMENTS_MAX_BYTES,
  SEND_APPROVAL_TTL_MS,
} from "../../shared/config";
import { sha256Hex } from "../../shared/crypto";
import {
  AddressId,
  AttachmentId,
  CredentialId,
  LedgerEntryId,
  OutgoingMailId,
  SendRuleId,
  SessionId,
  ViewRuleId,
  newId,
} from "../../shared/ids";
import { SCREEN_API } from "../../shared/screen-api";
import { insertAddress, pauseAddress } from "../../store/addresses";
import { insertCredential } from "../../store/agent-credentials";
import {
  insertAgent,
  setAgentDailySendLimit,
  setAgentSendAttachment,
  suspendAgent,
} from "../../store/agents";
import { listPendingApprovals } from "../../store/approval-requests";
import { Db, openDb } from "../../store/db";
import { runInDurableObject } from "cloudflare:test";
import {
  installMailStorage,
  MailView,
  sealMail,
} from "../../store/mail-content";
import { installSendBudget } from "../../store/send-budget";
import { planLimits } from "../../shared/contract";
import { UserId } from "../../shared/ids";
import { getFile } from "../../store/files";
import { insertLedgerEntry } from "../../store/ledger-entries";
import { insertMail, type MailRow } from "../../store/mails";
import {
  findOutgoingMail,
  listOutgoingAttachments,
} from "../../store/outgoing-mails";
import { insertSendRule, listSendRules } from "../../store/send-rules";
import { insertSession } from "../../store/sessions";
import { insertUser } from "../../store/users";
import { insertViewRule } from "../../store/view-rules";
import { RateLimiter } from "../core/rate-limiter";
import { OPERATIONS } from "../core/registry";
import { executeOperation } from "../core/run-operation";
import {
  canSendFromAddress,
  decodeBase64Strict,
  needsSendApproval,
} from "./send-mail";
import { isBlockedAttachment } from "../../shared/file-safety";

async function setupSendHarness(
  db: Db,
  sendHandler?: (mail: OutgoingEmailPayload) => Promise<SendMailOutcome>,
  retentionDays: number | null = null,
  capped = false,
) {
  const clock = new FakeClock(1_796_400_000_000);
  const user = userRow({
    ...(db.mail ? { id: db.mail.keys.owner } : {}),
    retention_days: retentionDays,
  });
  insertUser(db, user);
  const waiter = new FakeWaiter(clock);
  const sent: OutgoingEmailPayload[] = [];
  let seq = 0;
  const emailSender: EmailSender = {
    async send(mail) {
      sent.push(mail);
      if (sendHandler !== undefined) return sendHandler(mail);
      seq += 1;
      return { kind: "sent", message_id: `<cf-sent-${seq}@agent.example.com>` };
    },
  };

  const agent = agentRow({ name: "Muse-Sender" });
  const otherAgent = agentRow({ name: "Muse-Other" });
  insertAgent(db, agent);
  insertAgent(db, otherAgent);

  const agentKey = "send-test-key-0123456789";
  insertCredential(db, {
    id: newId(CredentialId),
    agent_id: agent.id,
    method: "key",
    key_hash: await sha256Hex(agentKey),
    oauth_client_id: null,
    app_name: null,
    app_key: null,
    consent_hash: null,
    created_at: clock.now(),
  });

  const sessionToken = "send-session-token-0123456789";
  insertSession(db, {
    id: newId(SessionId),
    token_hash: await sha256Hex(sessionToken),
    device_name: "Test",
    last_used_at: clock.now(),
    expires_at: clock.now() + 86_400_000,
  });

  const address = addressRow({ address: "sender@agent.example.com" });
  const otherAddress = addressRow({ address: "other@agent.example.com" });
  insertAddress(db, address);
  insertAddress(db, otherAddress);

  insertLedgerEntry(db, {
    id: newId(LedgerEntryId),
    agent_id: agent.id,
    address_id: address.id,
    service_id: null,
    source: "issued",
    registered_at: clock.now(),
  });
  insertViewRule(db, {
    id: newId(ViewRuleId),
    agent_id: agent.id,
    address_id: address.id,
    sender: null,
    service_id: null,
    mail_kind: null,
    origin: "issued",
    origin_id: null,
    created_at: clock.now(),
  });
  insertLedgerEntry(db, {
    id: newId(LedgerEntryId),
    agent_id: otherAgent.id,
    address_id: otherAddress.id,
    service_id: null,
    source: "issued",
    registered_at: clock.now(),
  });

  const deps = {
    db,
    clock,
    rateLimiter: new RateLimiter(clock),
    operations: OPERATIONS,
    config: {
      ...(db.mail
        ? {
            limits: {
              edition: "hosted" as const,
              limits: { ...planLimits("free", 1), monthly_dedicated_sends: 1 },
            },
          }
        : {}),
      address_domain: TEST_ADDRESS_DOMAIN,
      encryption_key: TEST_ENCRYPTION_KEY,
      sendingPaused: false,
      files: env.FILES,
      emailSender,
      ...(capped
        ? {
            limits: {
              edition: "hosted" as const,
              limits: {
                ...budgetLimits("free", 1),
                monthly_dedicated_sends: 1,
              },
            },
          }
        : {}),
    },
    waiter,
  };

  const callAgent = (operation: string, input: unknown) =>
    // Exercise the approval quota independently of the encrypted send fixture.
    executeOperation(
      capped
        ? {
            ...deps,
            config: {
              ...deps.config,
              limits: { edition: "self-hosted" as const },
            },
          }
        : deps,
      {
        channel: "mcp",
        credential: { method: "key", key: agentKey },
        operation,
        input,
      },
    );

  const callUser = (operation: string, input: unknown) =>
    executeOperation(deps, {
      channel: "api",
      session_token: sessionToken,
      origin: "https://app.example",
      host_origin: "https://app.example",
      operation,
      input,
    });

  return {
    clock,
    waiter,
    sent,
    user,
    agent,
    otherAgent,
    address,
    otherAddress,
    callAgent,
    callUser,
    stopService: () => {
      deps.config.sendingPaused = true;
    },
  };
}

it.each([true, false])(
  "checks the final monthly slot during approval (%s)",
  async (before) => {
    await withDb(async (db) => {
      prepareBudget(db);
      const h = await setupSendHarness(db, undefined, null, true);
      expect(
        await h.callAgent("send_mail", {
          from_address_id: h.address.id,
          to: ["review@elsewhere.org"],
          subject: "Test",
          body: "Approval",
          request_key: "budget-test-00001",
        }),
      ).toMatchObject({ result: { status: "waiting_approval" } });
      const date = new Date(h.clock.now());
      const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
      if (before) db.run("INSERT INTO send_budget VALUES('other',?)", start);
      else
        db.run(
          `CREATE TRIGGER final_slot AFTER UPDATE OF status ON approval_requests BEGIN INSERT INTO send_budget VALUES('other',${start});END`,
        );
      expect(
        await h.callUser("approve", {
          approval_id: listPendingApprovals(db, h.clock.now())[0]!.id,
        }),
      ).toMatchObject({
        result: { status: "rate_limited", message_id: "E10" },
      });
      expect(h.sent).toHaveLength(0);
    });
  },
);
describe("send_mail helpers", () => {
  it("evaluates send approval rules, daily limits, attachment rules, and file checks", () => {
    const rules = [{ recipient: "@example.com" }];
    expect(
      needsSendApproval({
        recipients: ["alice@example.com"],
        rules,
        sentToday: 19,
        dailySendLimit: 20,
        hasAttachments: false,
        sendAttachmentMode: "always",
      }),
    ).toBe(false);

    // Exceeds daily limit by 1 -> needs approval.
    expect(
      needsSendApproval({
        recipients: ["alice@example.com", "bob@example.com"],
        rules,
        sentToday: 19,
        dailySendLimit: 20,
        hasAttachments: false,
        sendAttachmentMode: "within_range",
      }),
    ).toBe(true);

    // Attachment with "always" needs approval; "within_range" does not.
    expect(
      needsSendApproval({
        recipients: ["alice@example.com"],
        rules,
        sentToday: 0,
        dailySendLimit: 20,
        hasAttachments: true,
        sendAttachmentMode: "always",
      }),
    ).toBe(true);
    expect(
      needsSendApproval({
        recipients: ["alice@example.com"],
        rules,
        sentToday: 0,
        dailySendLimit: 20,
        hasAttachments: true,
        sendAttachmentMode: "within_range",
      }),
    ).toBe(false);

    expect(
      isBlockedAttachment("installer.EXE", "application/octet-stream"),
    ).toBe(true);
    expect(isBlockedAttachment("run.sh", "text/plain")).toBe(true);
    expect(
      isBlockedAttachment("file.bin.txt", "application/x-msdownload"),
    ).toBe(true);
    expect(isBlockedAttachment("invoice.pdf", "application/pdf")).toBe(false);

    expect(
      new TextDecoder().decode(decodeBase64Strict("aGVsbG8=") ?? undefined),
    ).toBe("hello");
    expect(decodeBase64Strict("not!valid!base64")).toBeNull();
  });
});

describe("send_mail operation and send approvals", () => {
  it("sends directly when within send_rules, threads replies, uploads attachments, and is idempotent on request_key", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db);
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: h.agent.id,
        scope: "dedicated",
        address_id: null,
        recipient: "@example.com",
        created_at: h.clock.now(),
      });
      setAgentSendAttachment(db, h.agent.id, "within_range");

      const original = mailRow({
        address_id: h.address.id,
        from_address: "alice@example.com",
        subject: "Project kickoff",
        message_id: "<orig-1@example.com>",
        references: JSON.stringify(["<root-0@example.com>"]),
        received_at: h.clock.now() - 1000,
      });
      insertMail(db, original);

      const input = {
        from_address_id: h.address.id,
        to: ["Alice@Example.COM", "alice@example.com"],
        cc: ["alice@example.com", "bob@example.com", "BOB@example.com"],
        subject: "Re: Project kickoff",
        body: "Sounds great!",
        reply_to_mail_id: original.id,
        attachments: [
          {
            name: "plan.txt",
            type: "text/plain",
            content_base64: btoa("step 1"),
          },
        ],
        request_key: "send-direct-0001",
      };

      const first = await h.callAgent("send_mail", input);
      expect(first.kind).toBe("result");
      if (first.kind !== "result") return;
      expect(first.result.status).toBe("ok");
      expect(first.result.message_id).toBe("A23");
      expect(h.sent).toHaveLength(1);
      expect(h.sent[0]).toMatchObject({
        from: "sender@agent.example.com",
        to: ["alice@example.com"],
        cc: ["bob@example.com"],
        subject: "Re: Project kickoff",
        text: "Sounds great!",
        in_reply_to: "<orig-1@example.com>",
        references: ["<root-0@example.com>", "<orig-1@example.com>"],
      });

      const outgoingId = z
        .object({ outgoing_id: OutgoingMailId })
        .parse(first.result.data).outgoing_id;
      const row = findOutgoingMail(db, outgoingId);
      expect(row?.status).toBe("sent");
      expect(row?.message_id).toBe("<cf-sent-1@agent.example.com>");

      const attRows = listOutgoingAttachments(db, outgoingId);
      expect(attRows).toHaveLength(1);
      // Kept under the user, so all of the user's files share one prefix.
      expect(attRows[0]?.content_key).toBe(
        `${h.user.id}/out/${outgoingId}/${attRows[0]?.id ?? ""}`,
      );
      const storedBytes = await getFile(
        env.FILES,
        attRows[0]?.content_key ?? "",
      );
      expect(new TextDecoder().decode(storedBytes ?? undefined)).toBe("step 1");

      // Repeating same request_key returns the first result without sending twice.
      const replay = await h.callAgent("send_mail", input);
      expect(replay).toEqual(first);
      expect(h.sent).toHaveLength(1);
    });
  });

  it("does not send or keep files when there is no user", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db);
      db.run("DELETE FROM users");
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: h.agent.id,
        scope: "dedicated",
        address_id: null,
        recipient: "@example.com",
        created_at: h.clock.now(),
      });
      setAgentSendAttachment(db, h.agent.id, "within_range");

      const outcome = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["alice@example.com"],
        subject: "No user",
        body: "Body",
        attachments: [
          { name: "a.txt", type: "text/plain", content_base64: btoa("a") },
        ],
        request_key: "send-no-user-0001",
      });
      expect(outcome.kind).toBe("failed");
      expect(h.sent).toHaveLength(0);
      expect(
        db.all(z.object({ id: z.string() }), "SELECT id FROM outgoing_mails"),
      ).toHaveLength(0);
    });
  });

  it("returns send_failed (A15) when delivery fails and records failed status", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db, () =>
        Promise.resolve({ kind: "failed" }),
      );
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: h.agent.id,
        scope: "dedicated",
        address_id: null,
        recipient: "alice@example.com",
        created_at: h.clock.now(),
      });

      const res = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["alice@example.com"],
        subject: "Will fail",
        body: "Body",
        request_key: "send-fail-0001",
      });
      expect(res.kind).toBe("result");
      if (res.kind !== "result") return;
      expect(res.result).toMatchObject({
        status: "send_failed",
        message_id: "A15",
      });

      // Replaying same request_key returns send_failed without re-sending.
      const replay = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["alice@example.com"],
        subject: "Will fail",
        body: "Body",
        request_key: "send-fail-0001",
      });
      expect(replay).toEqual(res);
      expect(h.sent).toHaveLength(1);
    });
  });

  it("waits for approval outside send_rules, delivers on approve without double-send (SEC11), and wakes recall", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db);

      const waiting = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["external@stranger.example"],
        subject: "Hello stranger",
        body: "Full message body for review",
        attachments: [
          {
            name: "doc.txt",
            type: "text/plain",
            content_base64: btoa("attached content"),
          },
        ],
        request_key: "send-approve-0001",
      });
      expect(waiting.kind).toBe("result");
      if (waiting.kind !== "result") return;
      expect(waiting.result.status).toBe("waiting_approval");
      expect(waiting.result.message_id).toBe("A02");
      expect(h.sent).toHaveLength(0);
      const requestId = waiting.result.request_id;
      if (requestId === undefined) throw new Error("expected request_id");

      // list_approvals shows full mail details for human review on S04.
      const listed = await h.callUser("list_approvals", {});
      expect(listed.kind).toBe("result");
      if (listed.kind !== "result") return;
      const listData = SCREEN_API.list_approvals.output.parse(
        listed.result.data,
      );
      expect(listData.approvals).toHaveLength(1);
      const item = listData.approvals[0];
      expect(item?.kind).toBe("send");
      expect(item?.address).toBe("sender@agent.example.com");
      expect(item?.details).toEqual([
        { name: "to", value: "external@stranger.example" },
        { name: "subject", value: "Hello stranger" },
        { name: "body", value: "Full message body for review" },
        { name: "attachments", value: "doc.txt (16 B)" },
      ]);

      // Approve delivers the mail (reading attachment from R2).
      const approved = await h.callUser("approve", {
        approval_id: item?.approval_id,
      });
      expect(approved.kind).toBe("result");
      if (approved.kind !== "result") return;
      expect(approved.result).toMatchObject({
        status: "ok",
        message_id: "I16",
      });
      expect(h.sent).toHaveLength(1);
      expect(h.sent[0]?.attachments).toHaveLength(1);
      expect(
        new TextDecoder().decode(h.sent[0]?.attachments?.[0]?.content),
      ).toBe("attached content");

      // SEC11: double-clicking approve does NOT send a second email.
      const secondClick = await h.callUser("approve", {
        approval_id: item?.approval_id,
      });
      expect(secondClick.kind).toBe("result");
      expect(h.sent).toHaveLength(1);

      // Agent recalls with request_id and gets ok + outgoing_id.
      const recalled = await h.callAgent("send_mail", {
        request_id: requestId,
      });
      expect(recalled.kind).toBe("result");
      if (recalled.kind !== "result") return;
      expect(recalled.result.status).toBe("ok");
      expect(recalled.result.message_id).toBe("A30");
    });
  });

  it("handles reject, expiry, and target-changed cancellation (I14) cleanly", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db);

      // 1. Reject
      const w1 = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["a@outside.example"],
        subject: "Reject me",
        body: "Body",
        request_key: "send-rej-0001",
      });
      if (w1.kind !== "result" || w1.result.request_id === undefined)
        throw new Error("expected wait");
      const a1 = listPendingApprovals(db, h.clock.now())[0];
      if (a1 === undefined) throw new Error("expected approval");
      const rejected = await h.callUser("reject", { approval_id: a1.id });
      expect(rejected.kind === "result" && rejected.result.status).toBe(
        "rejected",
      );
      expect(
        findOutgoingMail(db, OutgoingMailId.parse(a1.target_id))?.status,
      ).toBe("rejected");
      const r1 = await h.callAgent("send_mail", {
        request_id: w1.result.request_id,
      });
      expect(r1.kind === "result" && r1.result).toMatchObject({
        status: "rejected",
        message_id: "A04",
      });

      // 2. Expiry after 24 hours (stays pending after 1 hour)
      const w2 = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["b@outside.example"],
        subject: "Expire me",
        body: "Body",
        request_key: "send-exp-0001",
      });
      if (w2.kind !== "result" || w2.result.request_id === undefined)
        throw new Error("expected wait");
      const a2 = listPendingApprovals(db, h.clock.now())[0];
      if (a2 === undefined) throw new Error("expected approval");
      expect(a2.expires_at - a2.created_at).toBe(SEND_APPROVAL_TTL_MS);
      h.clock.advance(SEND_APPROVAL_TTL_MS + 1);
      const r2 = await h.callAgent("send_mail", {
        request_id: w2.result.request_id,
      });
      expect(r2.kind === "result" && r2.result).toMatchObject({
        status: "expired",
        message_id: "A05",
      });
      expect(
        findOutgoingMail(db, OutgoingMailId.parse(a2.target_id))?.status,
      ).toBe("expired");

      // 3. Sender address paused while waiting -> approve cancels with I14 and never sends.
      const w3 = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["c@outside.example"],
        subject: "Paused while waiting",
        body: "Body",
        request_key: "send-cancel-0001",
      });
      if (w3.kind !== "result" || w3.result.request_id === undefined)
        throw new Error("expected wait");
      const a3 = listPendingApprovals(db, h.clock.now())[0];
      if (a3 === undefined) throw new Error("expected approval");
      pauseAddress(db, h.address.id, "user", h.clock.now());
      const cancelled = await h.callUser("approve", { approval_id: a3.id });
      expect(cancelled.kind === "result" && cancelled.result).toMatchObject({
        status: "not_found",
        message_id: "I14",
      });
      expect(
        findOutgoingMail(db, OutgoingMailId.parse(a3.target_id))?.status,
      ).toBe("cancelled");
      expect(h.sent).toHaveLength(0);
      const r3 = await h.callAgent("send_mail", {
        request_id: w3.result.request_id,
      });
      expect(r3.kind === "result" && r3.result).toMatchObject({
        status: "not_found",
        message_id: "A07",
      });
    });
  });

  it("cancels send approval with I13 when agent is suspended", async () => {
    await withDb(async (db) => {
      const h1 = await setupSendHarness(db);
      const w1 = await h1.callAgent("send_mail", {
        from_address_id: h1.address.id,
        to: ["d@outside.example"],
        subject: "Suspended agent",
        body: "Body",
        request_key: "send-susp-0001",
      });
      if (w1.kind !== "result" || w1.result.request_id === undefined)
        throw new Error("expected wait");
      const a1 = listPendingApprovals(db, h1.clock.now())[0];
      if (a1 === undefined) throw new Error("expected approval");
      suspendAgent(db, h1.agent.id, "self");
      const cancelled = await h1.callUser("approve", { approval_id: a1.id });
      expect(cancelled.kind === "result" && cancelled.result).toMatchObject({
        status: "not_found",
        message_id: "I13",
      });
      expect(
        findOutgoingMail(db, OutgoingMailId.parse(a1.target_id))?.status,
      ).toBe("cancelled");
      expect(h1.sent).toHaveLength(0);
    });
  });

  it("records send_failed and wakes with A15 when approved delivery fails", async () => {
    await withDb(async (db) => {
      const h2 = await setupSendHarness(db, () =>
        Promise.resolve({ kind: "failed" }),
      );
      const w2 = await h2.callAgent("send_mail", {
        from_address_id: h2.address.id,
        to: ["e@outside.example"],
        subject: "Approved fail",
        body: "Body",
        request_key: "send-appfail-0001",
      });
      if (w2.kind !== "result" || w2.result.request_id === undefined)
        throw new Error("expected wait");
      const a2 = listPendingApprovals(db, h2.clock.now())[0];
      if (a2 === undefined) throw new Error("expected approval");
      const approved = await h2.callUser("approve", { approval_id: a2.id });
      expect(approved.kind === "result" && approved.result).toMatchObject({
        status: "send_failed",
        message_id: "E06",
      });
      expect(
        findOutgoingMail(db, OutgoingMailId.parse(a2.target_id))?.status,
      ).toBe("failed");
      const recalled = await h2.callAgent("send_mail", {
        request_id: w2.result.request_id,
      });
      expect(recalled.kind === "result" && recalled.result).toMatchObject({
        status: "send_failed",
        message_id: "A15",
      });
    });
  });

  it("enforces SEC01 scope, executable/size attachment limits, daily send limit, and SEC07 audit privacy", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db);
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: h.agent.id,
        scope: "dedicated",
        address_id: null,
        recipient: "@example.com",
        created_at: h.clock.now(),
      });
      setAgentDailySendLimit(db, h.agent.id, 1);

      // Other agent's address -> not_found even with blocked attachment.
      const otherRes = await h.callAgent("send_mail", {
        from_address_id: h.otherAddress.id,
        to: ["a@example.com"],
        subject: "Probe",
        body: "Body",
        attachments: [
          {
            name: "bad.exe",
            type: "application/x-msdownload",
            content_base64: btoa("x"),
          },
        ],
        request_key: "send-scope-0001",
      });
      expect(otherRes.kind === "result" && otherRes.result.status).toBe(
        "not_found",
      );

      // Unreadable reply_to_mail_id -> not_found.
      const secretMail = mailRow({
        address_id: h.otherAddress.id,
        from_address: "secret@example.com",
        subject: "Secret",
        received_at: h.clock.now(),
      });
      insertMail(db, secretMail);
      const badReply = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["a@example.com"],
        subject: "Reply probe",
        body: "Body",
        reply_to_mail_id: secretMail.id,
        request_key: "send-scope-0002",
      });
      expect(badReply.kind === "result" && badReply.result.status).toBe(
        "not_found",
      );

      // Executable attachment -> file_not_allowed (A12).
      const blocked = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["a@example.com"],
        subject: "Exe",
        body: "Body",
        attachments: [
          {
            name: "payload.exe",
            type: "application/octet-stream",
            content_base64: btoa("MZ"),
          },
        ],
        request_key: "send-exe-0001",
      });
      expect(blocked.kind === "result" && blocked.result).toMatchObject({
        status: "file_not_allowed",
        message_id: "A12",
      });

      // Oversized attachment (> 18MB) -> file_too_large (A11).
      const bigBase64 = "A".repeat(
        Math.ceil((((OUTGOING_ATTACHMENTS_MAX_BYTES + 3) / 3) * 4) / 4) * 4,
      );
      const tooLarge = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["a@example.com"],
        subject: "Huge",
        body: "Body",
        attachments: [
          {
            name: "huge.bin.txt",
            type: "text/plain",
            content_base64: bigBase64,
          },
        ],
        request_key: "send-huge-0001",
      });
      expect(tooLarge.kind === "result" && tooLarge.result).toMatchObject({
        status: "file_too_large",
        message_id: "A11",
      });

      // Daily limit = 1: first send goes through, second send requires approval.
      const ok1 = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["a@example.com"],
        subject: "SECRET_SUBJECT_XYZ",
        body: "SECRET_BODY_XYZ",
        request_key: "send-limit-0001",
      });
      expect(ok1.kind === "result" && ok1.result.status).toBe("ok");

      const wait2 = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["a@example.com"],
        subject: "Second today",
        body: "Body",
        request_key: "send-limit-0002",
      });
      expect(wait2.kind === "result" && wait2.result.status).toBe(
        "waiting_approval",
      );

      // SEC07: audit logs never contain subject or body.
      const logs = JSON.stringify(
        db.all(z.record(z.string(), z.unknown()), "SELECT * FROM audit_logs"),
      );
      expect(logs).not.toContain("SECRET_SUBJECT_XYZ");
      expect(logs).not.toContain("SECRET_BODY_XYZ");

      // Invalid base64 attachment -> invalid_input (A08).
      const badB64 = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["a@example.com"],
        subject: "Bad b64",
        body: "Body",
        attachments: [
          {
            name: "note.txt",
            type: "text/plain",
            content_base64: "%%%not-base64%%%",
          },
        ],
        request_key: "send-badb64-0001",
      });
      expect(badB64.kind === "result" && badB64.result).toMatchObject({
        status: "invalid_input",
        message_id: "A08",
      });

      // canSendFromAddress rejects missing or personal addresses.
      expect(canSendFromAddress(db, h.agent.id, newId(AddressId))).toBe(false);
      const personal = addressRow({
        kind: "personal",
        address: "me@gmail.com",
      });
      insertAddress(db, personal);
      expect(canSendFromAddress(db, h.agent.id, personal.id)).toBe(false);
    });
  });

  it("sets delete_at from retention_days, tolerates malformed reply references, and fails cleanly when emailSender or R2 blob is missing", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db, undefined, 30);
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: h.agent.id,
        scope: "dedicated",
        address_id: null,
        recipient: "@example.com",
        created_at: h.clock.now(),
      });
      const badRefsMail = mailRow({
        address_id: h.address.id,
        from_address: "alice@example.com",
        subject: "Broken refs",
        message_id: null,
        references: "{not-json",
        received_at: h.clock.now() - 1000,
      });
      insertMail(db, badRefsMail);

      const sent = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["alice@example.com"],
        subject: "Re: Broken refs",
        body: "Still sends cleanly",
        reply_to_mail_id: badRefsMail.id,
        request_key: "send-ret-0001",
      });
      expect(sent.kind === "result" && sent.result.status).toBe("ok");
      if (sent.kind === "result") {
        const outId = z
          .object({ outgoing_id: OutgoingMailId })
          .parse(sent.result.data).outgoing_id;
        expect(findOutgoingMail(db, outId)?.delete_at).toBe(
          h.clock.now() + 30 * 24 * 60 * 60 * 1000,
        );
      }

      // Approved mail whose R2 blob vanished -> send_failed.
      const waitAtt = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["outside@other.example"],
        subject: "Missing blob",
        body: "Body",
        attachments: [
          {
            name: "gone.txt",
            type: "text/plain",
            content_base64: btoa("hello"),
          },
        ],
        request_key: "send-missing-blob-0001",
      });
      if (waitAtt.kind !== "result" || waitAtt.result.request_id === undefined)
        throw new Error("expected wait");
      const approval = listPendingApprovals(db, h.clock.now())[0];
      if (approval === undefined) throw new Error("expected approval");
      const attRows = listOutgoingAttachments(
        db,
        OutgoingMailId.parse(approval.target_id),
      );
      for (const att of attRows) await env.FILES.delete(att.content_key);
      await h.callUser("approve", { approval_id: approval.id });
      const recalled = await h.callAgent("send_mail", {
        request_id: waitAtt.result.request_id,
      });
      expect(recalled.kind === "result" && recalled.result).toMatchObject({
        status: "send_failed",
        message_id: "A15",
      });

      // Missing emailSender binding fails cleanly with send_failed.
      const noSenderRes = await executeOperation(
        {
          db,
          clock: h.clock,
          rateLimiter: new RateLimiter(h.clock),
          operations: OPERATIONS,
          config: {
            ...(db.mail
              ? {
                  limits: {
                    edition: "hosted" as const,
                    limits: {
                      ...planLimits("free", 1),
                      monthly_dedicated_sends: 1,
                    },
                  },
                }
              : {}),
            address_domain: TEST_ADDRESS_DOMAIN,
            encryption_key: TEST_ENCRYPTION_KEY,
          },
          waiter: new FakeWaiter(h.clock),
        },
        {
          channel: "mcp",
          credential: { method: "key", key: "send-test-key-0123456789" },
          operation: "send_mail",
          input: {
            from_address_id: h.address.id,
            to: ["alice@example.com"],
            subject: "No binding",
            body: "Body",
            request_key: "send-nobinding-0001",
          },
        },
      );
      expect(noSenderRes.kind === "result" && noSenderRes.result).toMatchObject(
        {
          status: "send_failed",
          message_id: "A15",
        },
      );
    });
  });

  it("replies without approval to a verified sender the agent may read, but asks for others", async () => {
    const outcome = await withDb(async (db) => {
      const h = await setupSendHarness(db);
      const senders: [string, Partial<MailRow>][] = [
        ["alice@reply.example", {}],
        ["bob@unverified.example", { sender_verified: false }],
        ["eve@risky.example", { risk: ["injection_phrase"] }],
      ];
      for (const [from, extra] of senders) {
        insertMail(
          db,
          mailRow({
            address_id: h.address.id,
            from_address: from,
            received_at: h.clock.now() - 1000,
            ...extra,
          }),
        );
      }
      const send = (to: string[], key: string) =>
        h.callAgent("send_mail", {
          from_address_id: h.address.id,
          to,
          subject: "Re: hello",
          body: "Thanks.",
          request_key: key,
        });
      return {
        reply: await send(["Alice@Reply.example"], "reply-direct-0001"),
        unverified: await send(["bob@unverified.example"], "reply-unver-0001"),
        risky: await send(["eve@risky.example"], "reply-risky-0001"),
        mixed: await send(
          ["alice@reply.example", "stranger@else.example"],
          "reply-mixed-0001",
        ),
      };
    });
    expect(outcome.reply).toMatchObject({ result: { status: "ok" } });
    for (const asked of [outcome.unverified, outcome.risky, outcome.mixed])
      expect(asked).toMatchObject({ result: { status: "waiting_approval" } });
  });

  it("optionally adds unmatched recipients to dedicated send_rules on approval", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db);
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: h.agent.id,
        scope: "dedicated",
        address_id: null,
        recipient: "@example.com",
        created_at: h.clock.now(),
      });

      const first = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["partner@outside.example"],
        cc: ["team@example.com"],
        subject: "First contact",
        body: "Hello",
        request_key: "send-allow-rule-0001",
      });
      expect(first.kind === "result" && first.result.status).toBe(
        "waiting_approval",
      );

      const listed = await h.callUser("list_approvals", {});
      expect(listed.kind).toBe("result");
      if (listed.kind !== "result") return;
      const listData = SCREEN_API.list_approvals.output.parse(
        listed.result.data,
      );
      const item = listData.approvals[0];
      expect(item?.allowable_recipients).toEqual(["partner@outside.example"]);

      const approved = await h.callUser("approve", {
        approval_id: item?.approval_id,
        allow_recipients: true,
      });
      expect(approved.kind === "result" && approved.result).toMatchObject({
        status: "ok",
        message_id: "I16",
      });

      const rules = listSendRules(db, h.agent.id, "dedicated").map(
        (r) => r.recipient,
      );
      expect(rules).toEqual(["@example.com", "partner@outside.example"]);

      // Audit log records the added send rule.
      const settingLogs = db.all(
        z.object({ action: z.string(), result: z.string() }),
        "SELECT action, result FROM audit_logs WHERE action = 'setting_changed'",
      );
      expect(settingLogs).toContainEqual({
        action: "setting_changed",
        result: "send_rule_added",
      });

      // Next send to the same recipient succeeds immediately without approval.
      const second = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["partner@outside.example"],
        subject: "Follow-up",
        body: "Still hello",
        request_key: "send-allow-rule-0002",
      });
      expect(second.kind === "result" && second.result.status).toBe("ok");
      expect(h.sent).toHaveLength(2);
    });
  });

  it("omits allowable_recipients when approval is only needed for attachments", async () => {
    await withDb(async (db) => {
      const h = await setupSendHarness(db);
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: h.agent.id,
        scope: "dedicated",
        address_id: null,
        recipient: "alice@example.com",
        created_at: h.clock.now(),
      });
      const wait = await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["alice@example.com"],
        subject: "With attachment",
        body: "See attached",
        attachments: [
          {
            name: "note.txt",
            type: "text/plain",
            content_base64: btoa("hello"),
          },
        ],
        request_key: "send-att-only-0001",
      });
      expect(wait.kind === "result" && wait.result.status).toBe(
        "waiting_approval",
      );
      const listed = await h.callUser("list_approvals", {});
      if (listed.kind !== "result") throw new Error("expected result");
      const listData = SCREEN_API.list_approvals.output.parse(
        listed.result.data,
      );
      expect(listData.approvals[0]?.allowable_recipients).toBeUndefined();
    });
  });
});

it.each([
  "sent",
  "failed",
  "timeout",
  "reply",
  "hidden-reply",
  "upload-error",
  "pending-upload-error",
  "approve-timeout",
  "limit-before",
  "limit-after",
])("guards direct hosted dispatch and replay (%s)", async (mode) => {
  const owner = newId(UserId);
  await runInDurableObject(
    env.DATA_STORE.getByName(owner),
    async (_, state) => {
      const base = openDb(state.storage);
      installMailStorage(base);
      installSendBudget(base);
      // Storage encryption is exercised with real account keys in the hosted suite.
      const view = new MailView({
        owner,
        version: 1,
        seal: (_kind, _id, value) =>
          Promise.resolve(new TextEncoder().encode(value).buffer),
        open: (_v, _kind, _id, box) =>
          Promise.resolve(new TextDecoder().decode(box)),
        senderTag: (_scope, text) => Promise.resolve(text),
        file: () => Promise.reject(Error("Unexpected file")),
      });
      const db = new Db(state.storage, view);
      const h = await setupSendHarness(db, async () => {
        await Promise.resolve();
        if (mode.endsWith("timeout")) throw Error("timeout");
        return mode === "sent"
          ? { kind: "sent", message_id: "message" }
          : { kind: "failed" };
      });
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: h.agent.id,
        scope: "dedicated",
        address_id: null,
        recipient: "@example.com",
        created_at: h.clock.now(),
      });
      setAgentSendAttachment(db, h.agent.id, "within_range");
      const input = {
        from_address_id: h.address.id,
        to: ["alice@example.com"],
        subject: "A private message",
        body: "secret",
        request_key: "hosted-direct-001",
        attachments: [
          { name: "a.txt", type: "text/plain", content_base64: btoa("a") },
        ],
      };
      if (mode.endsWith("upload-error")) {
        if (mode === "pending-upload-error")
          input.to = ["outside@elsewhere.org"];
        const put = vi
          .spyOn(env.FILES, "put")
          .mockRejectedValueOnce(Error("offline"));
        try {
          for (let i = 0; i < 2; i++)
            expect(await h.callAgent("send_mail", input)).toMatchObject({
              result: { status: "send_failed", message_id: "A15" },
            });
          expect(put).toHaveBeenCalledTimes(1);
          expect(h.sent).toHaveLength(0);
          expect(listPendingApprovals(db, h.clock.now())).toHaveLength(0);
          expect(
            db.run(
              "UPDATE outgoing_mails SET deleted_at=1 WHERE status='failed'",
            ),
          ).toBe(1);
        } finally {
          put.mockRestore();
        }
        return;
      }
      if (mode.endsWith("reply")) {
        const original = mailRow({
          address_id: h.address.id,
          from_address: "",
          subject: "",
          agent_text: "",
        });
        const save = await sealMail(
          view.keys,
          original.id,
          h.address.id,
          { subject: "hi", from_address: "Contact@elsewhere.org" },
          original,
          [],
        );
        insertMail(db, original);
        save(db);
        if (mode === "hidden-reply")
          db.run("UPDATE mails SET hidden_from_agents=1");
        const result = await h.callAgent("send_mail", {
          ...input,
          to: ["contact@elsewhere.org"],
        });
        expect(h.sent).toHaveLength(mode === "reply" ? 1 : 0);
        if (mode === "hidden-reply")
          expect(result).toMatchObject({
            result: { status: "waiting_approval" },
          });
        return;
      }
      if (mode.startsWith("limit") || mode === "approve-timeout") {
        const pending = await h.callAgent("send_mail", {
          ...input,
          to: ["review@elsewhere.org"],
        });
        expect(pending).toMatchObject({
          result: { status: "waiting_approval" },
        });
        const approval = listPendingApprovals(db, h.clock.now())[0]!;
        const date = new Date(h.clock.now());
        const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
        if (mode === "limit-before")
          db.run("INSERT INTO send_budget VALUES('other',?)", start);
        if (mode === "limit-after")
          db.run(
            `CREATE TRIGGER last_slot AFTER UPDATE OF status ON approval_requests BEGIN INSERT INTO send_budget VALUES('other',${start});END`,
          );
        if (mode === "limit-before") {
          const detail = await h.callUser("read_any_mail", {
            mail_id: approval.target_id,
          });
          expect(detail).toMatchObject({
            result: {
              data: {
                pending_approval: {
                  send_blocked: "E10",
                  send_usage: { used: 1, limit: 1 },
                },
              },
            },
          });
        }
        const result = await h.callUser("approve", {
          approval_id: approval.id,
        });
        expect(result).toMatchObject({
          result:
            mode === "approve-timeout"
              ? { status: "send_failed", message_id: "E11" }
              : { status: "rate_limited", message_id: "E10" },
        });
        expect(h.sent).toHaveLength(mode === "approve-timeout" ? 1 : 0);
        return;
      }
      expect(
        await h.callAgent("send_mail", {
          ...input,
          request_key: "invalid-file-0001",
          attachments: [{ attachment_id: newId(AttachmentId) }],
        }),
      ).toMatchObject({ result: { status: "not_found" } });
      const expected =
        mode === "sent"
          ? { status: "ok" }
          : { status: "send_failed", message_id: "A35" };
      expect(await h.callAgent("send_mail", input)).toMatchObject({
        result: expected,
      });
      expect(await h.callAgent("send_mail", input)).toMatchObject({
        result: expected,
      });
      expect(
        await h.callAgent("send_mail", {
          ...input,
          request_key: "hosted-direct-002",
        }),
      ).toMatchObject({
        result: { status: "rate_limited", message_id: "A34" },
      });
      expect(h.sent).toHaveLength(1);
    },
  );
});

it("honors the operator stop before queuing or dispatching", async () => {
  await withDb(async (db) => {
    const h = await setupSendHarness(db);
    h.stopService();
    expect(
      await h.callAgent("send_mail", {
        from_address_id: h.address.id,
        to: ["to@example.org"],
        subject: "Test",
        body: "Paused",
        request_key: "paused-service-0001",
      }),
    ).toMatchObject({ result: { status: "not_available", message_id: "A36" } });
    expect(listPendingApprovals(db, h.clock.now())).toHaveLength(0);
    expect(h.sent).toHaveLength(0);
  });
});
