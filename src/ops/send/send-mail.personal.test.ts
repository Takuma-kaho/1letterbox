import { planLimits } from "../../shared/contract";
// send_mail from a personal address: allowed by the user, sent with the mail
// service of that address, approval for every recipient outside its range,
// and send_disconnected when sending is cut off.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  approvalHarness,
  onlyApprovalId,
  requestIdOf,
} from "../../../test/helpers/approvals";
import { AGENT_OPERATIONS } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { fakeNotifier } from "../../../test/helpers/notifier";
import { userRow } from "../../../test/helpers/rows";
import type { GmailSendOutcome, PersonalSender } from "../../external/google";
import { encryptSecret, importSecretKey } from "../../shared/crypto";
import { OutgoingMailId } from "../../shared/ids";
import { SCREEN_API } from "../../shared/screen-api";
import type { Db } from "../../store/db";
import {
  connectSending,
  findMailConnectionByAddress,
} from "../../store/mail-connections";
import { findOutgoingMail } from "../../store/outgoing-mails";
import { listSendRules } from "../../store/send-rules";
import { insertUser } from "../../store/users";
import { SEND_SECRET_CONTEXT } from "../connections/connect-sending";
import type { OperationOutcome } from "../core/run-operation";

const PERSONAL = "someone@personal.example";

/** A personal sender stub that records each mail and answers as told. */
function stubSender(answer: GmailSendOutcome = { kind: "sent" }) {
  const sent: { refresh_token: string; raw: string; large: boolean }[] = [];
  const sender: PersonalSender = {
    send(input) {
      sent.push(input);
      return Promise.resolve(answer);
    },
  };
  return { sender, sent };
}

/** A user, an agent, and a connected personal address with sending connected. */
async function setup(db: Db, sender: PersonalSender | undefined) {
  insertUser(db, userRow());
  const { notifier, notices } = fakeNotifier();
  const t = await approvalHarness(
    db,
    AGENT_OPERATIONS,
    undefined,
    TEST_ENCRYPTION_KEY,
    sender === undefined ? { notifier } : { personalSender: sender, notifier },
  );
  const connected = await t.userCall("connect_mail", { address: PERSONAL });
  if (connected.kind !== "result") throw new Error("Expected a result.");
  const { address_id, connection_id } = SCREEN_API.connect_mail.output.parse(
    connected.result.data,
  );
  const key = await importSecretKey(TEST_ENCRYPTION_KEY);
  const sealed = await encryptSecret(key, "refresh-1", SEND_SECRET_CONTEXT);
  connectSending(db, connection_id, {
    account: PERSONAL,
    secret: new Uint8Array(sealed).buffer,
  });
  const send = (to: string, request_key: string) =>
    t.agentCall("send_mail", {
      from_address_id: address_id,
      to: [to],
      subject: "こんにちは",
      body: "Hello from the agent.",
      request_key,
    });
  const allow = () =>
    t.userCall("allow_personal_sender", {
      agent_id: t.agent.id,
      address_id,
    });
  return { ...t, address_id, send, allow, notices };
}

function resultOf(outcome: OperationOutcome) {
  if (outcome.kind !== "result") throw new Error("Expected a result.");
  return outcome.result;
}

describe("send_mail from a personal address", () => {
  it("is not found until the user allows the agent to send from it", async () => {
    await withDb(async (db) => {
      const { sender, sent } = stubSender();
      const t = await setup(db, sender);
      expect(
        resultOf(await t.send("friend@example.com", "request-1")),
      ).toMatchObject({ status: "not_found" });
      expect(sent).toEqual([]);
    });
  });

  it("asks approval for a recipient outside the range, then sends the built mail with Gmail", async () => {
    await withDb(async (db) => {
      const { sender, sent } = stubSender();
      const t = await setup(db, sender);
      await t.allow();

      const first = await t.send("friend@example.com", "request-1");
      expect(resultOf(first).status).toBe("waiting_approval");
      expect(sent).toEqual([]);
      // The user is asked (N09; the kind is decided when it is sent).
      expect(t.notices.map((n) => n.kind)).toEqual(["approval_request"]);

      // The approval says it goes out from the personal address (W09).
      const listed = resultOf(await t.userCall("list_approvals", {}));
      expect(
        SCREEN_API.list_approvals.output.parse(listed.data).approvals,
      ).toEqual([
        expect.objectContaining({ address: PERSONAL, from_personal: true }),
      ]);

      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      const again = resultOf(
        await t.agentCall("send_mail", { request_id: requestIdOf(first) }),
      );
      expect(again).toMatchObject({ status: "ok", message_id: "A30" });

      const outgoingId = z
        .object({ outgoing_id: OutgoingMailId })
        .parse(again.data).outgoing_id;
      const outgoing = findOutgoingMail(db, outgoingId);
      expect(outgoing).toMatchObject({
        status: "sent",
        message_id: `<${outgoingId}@agent.example.com>`,
      });
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        refresh_token: "refresh-1",
        large: false,
      });
      expect(sent[0]?.raw).toContain(`From: ${PERSONAL}\r\n`);
      expect(sent[0]?.raw).toContain("To: friend@example.com\r\n");
      expect(sent[0]?.raw).toContain(
        `Message-ID: <${outgoingId}@agent.example.com>\r\n`,
      );
    });
  });

  it("sends at once inside the range, and marks sending cut off when Gmail no longer takes the key", async () => {
    await withDb(async (db) => {
      const { sender, sent } = stubSender({ kind: "disconnected" });
      const t = await setup(db, sender);
      await t.allow();
      await t.userCall("add_personal_send_rule", {
        agent_id: t.agent.id,
        address_id: t.address_id,
        recipient: "@example.com",
      });

      expect(
        resultOf(await t.send("friend@example.com", "request-1")),
      ).toMatchObject({ status: "send_disconnected", message_id: "A19" });
      expect(sent).toHaveLength(1);
      expect(findMailConnectionByAddress(db, t.address_id)?.send_status).toBe(
        "expired",
      );

      // While it is cut off, nothing is tried.
      expect(
        resultOf(await t.send("friend@example.com", "request-2")),
      ).toMatchObject({ status: "send_disconnected", message_id: "A19" });
      expect(sent).toHaveLength(1);
      // The user is told once (N10).
      expect(t.notices).toEqual([{ kind: "send_disconnected" }]);
    });
  });

  it("cancels an approval with send_disconnected when sending was cut off while waiting", async () => {
    await withDb(async (db) => {
      const { sender, sent } = stubSender();
      const t = await setup(db, sender);
      await t.allow();
      const first = await t.send("friend@example.com", "request-1");
      db.run("UPDATE mail_connections SET send_status = 'expired'");

      expect(
        resultOf(
          await t.userCall("approve", { approval_id: onlyApprovalId(db) }),
        ),
      ).toMatchObject({ status: "not_found", message_id: "I14" });
      expect(
        resultOf(
          await t.agentCall("send_mail", { request_id: requestIdOf(first) }),
        ),
      ).toMatchObject({ status: "send_disconnected", message_id: "A19" });
      expect(sent).toEqual([]);
    });
  });

  it("returns W08 to the screen and A19 to the agent when approved delivery hits a revoked Gmail token", async () => {
    await withDb(async (db) => {
      const { sender } = stubSender({ kind: "disconnected" });
      const t = await setup(db, sender);
      await t.allow();
      const first = await t.send("friend@example.com", "request-1");

      expect(
        resultOf(
          await t.userCall("approve", { approval_id: onlyApprovalId(db) }),
        ),
      ).toMatchObject({
        status: "send_disconnected",
        message_id: "W08",
        message_params: { address: "someone@personal.example" },
      });
      expect(
        resultOf(
          await t.agentCall("send_mail", { request_id: requestIdOf(first) }),
        ),
      ).toMatchObject({ status: "send_disconnected", message_id: "A19" });
    });
  });

  it("never exposes allowable_recipients or adds send_rules for personal addresses (T18)", async () => {
    await withDb(async (db) => {
      const { sender } = stubSender();
      const t = await setup(db, sender);
      await t.allow();
      await t.send("friend@example.com", "request-t18");

      const listed = await t.userCall("list_approvals", {});
      const listData = SCREEN_API.list_approvals.output.parse(
        resultOf(listed).data,
      );
      expect(listData.approvals[0]?.from_personal).toBe(true);
      expect(listData.approvals[0]?.allowable_recipients).toBeUndefined();

      expect(
        resultOf(
          await t.userCall("approve", {
            approval_id: onlyApprovalId(db),
            allow_recipients: true,
          }),
        ),
      ).toMatchObject({ status: "ok", message_id: "I16" });
      expect(listSendRules(db, t.agent.id)).toEqual([]);
    });
  });

  it("fails the send, and keeps sending connected, when Gmail fails or is not set up", async () => {
    await withDb(async (db) => {
      const { sender } = stubSender({ kind: "failed" });
      const t = await setup(db, sender);
      await t.allow();
      await t.userCall("add_personal_send_rule", {
        agent_id: t.agent.id,
        address_id: t.address_id,
        recipient: "@example.com",
      });
      expect(
        resultOf(await t.send("friend@example.com", "request-1")),
      ).toMatchObject({ status: "send_failed", message_id: "A15" });
      expect(findMailConnectionByAddress(db, t.address_id)?.send_status).toBe(
        "connected",
      );
    });
    await withDb(async (db) => {
      const t = await setup(db, undefined);
      await t.allow();
      await t.userCall("add_personal_send_rule", {
        agent_id: t.agent.id,
        address_id: t.address_id,
        recipient: "@example.com",
      });
      expect(
        resultOf(await t.send("friend@example.com", "request-1")),
      ).toMatchObject({ status: "send_failed", message_id: "A15" });
    });
  });
});
it.each([false, true])(
  "rechecks hosted Gmail permission at handoff (paused=%s)",
  async (paused) => {
    await withDb(async (db) => {
      const { sender, sent } = stubSender();
      const t = await setup(db, sender);
      await t.allow();
      const pending = await t.send("contact@example.org", "request-1");
      expect(resultOf(pending).status).toBe("waiting_approval");
      const link = findMailConnectionByAddress(db, t.address_id)!;
      const sealed = await encryptSecret(
        await importSecretKey(TEST_ENCRYPTION_KEY),
        "hosted-token",
        SEND_SECRET_CONTEXT + ":" + t.address_id,
      );
      connectSending(db, link.id, {
        account: PERSONAL,
        secret: new Uint8Array(sealed).buffer,
      });
      t.deps.config.limits = {
        edition: "hosted",
        limits: planLimits("free", 1),
      };
      if (paused)
        db.run(
          "CREATE TRIGGER pause_on_approval AFTER UPDATE OF status ON approval_requests BEGIN UPDATE addresses SET status='paused', paused_by='user',paused_at=1 WHERE kind='personal';END",
        );
      const approval = resultOf(
        await t.userCall("approve", { approval_id: onlyApprovalId(db) }),
      );
      if (paused)
        expect(approval).toMatchObject({
          status: "send_failed",
          message_id: "E06",
        });
      expect(sent).toHaveLength(paused ? 0 : 1);
      if (!paused) expect(sent[0]?.refresh_token).toBe("hosted-token");
    });
  },
);

it.each(["decrypt", "handoff"])(
  "ends the approved Gmail wait after a %s error",
  async (mode) => {
    await withDb(async (db) => {
      const t = await setup(db, {
        send: () => Promise.reject(Error("lost response")),
      });
      await t.allow();
      const pending = await t.send("friend@example.org", "request-1");
      if (mode === "decrypt")
        db.run("UPDATE mail_connections SET send_secret=x'01'");
      expect(
        resultOf(
          await t.userCall("approve", { approval_id: onlyApprovalId(db) }),
        ),
      ).toMatchObject({
        status: "send_failed",
        message_id: mode === "decrypt" ? "E06" : "E11",
      });
      expect(
        resultOf(
          await t.agentCall("send_mail", { request_id: requestIdOf(pending) }),
        ),
      ).toMatchObject({
        status: "send_failed",
        message_id: mode === "decrypt" ? "A15" : "A35",
      });
    });
  },
);
