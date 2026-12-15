import { attachBrowser } from "../../store/browser-notices";
import { insertSession } from "../../store/sessions";
import { SessionId } from "../../shared/ids";
// Notices: the text in the user's language from IDs only, and sending to
// browsers, Discord and Telegram.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { putCode } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { FakeClock } from "../../../test/helpers/clock";
import { addressRow, agentRow, userRow } from "../../../test/helpers/rows";
import { toBase64Url } from "../../external/web-push";
import {
  AddressId,
  ApprovalId,
  NotificationTargetId,
  OutgoingMailId,
  newId,
  type AgentId,
} from "../../shared/ids";
import type { Locale } from "../../shared/i18n";
import { insertAddress } from "../../store/addresses";
import { insertAgent } from "../../store/agents";
import { insertApproval } from "../../store/approval-requests";
import type { Db } from "../../store/db";
import {
  insertNotificationTarget,
  listNotificationTargets,
} from "../../store/notification-targets";
import { insertOutgoingMail } from "../../store/outgoing-mails";
import { insertUser } from "../../store/users";
import {
  createNotifier,
  noticeMessage,
  sealTargetSecret,
  type TargetSecret,
} from "./notify";

const ORIGIN = "https://app.example";

function approval(
  db: Db,
  agentId: AgentId,
  kind: "code" | "send" | "operation",
  targetId: string | null,
) {
  const id = newId(ApprovalId);
  insertApproval(db, {
    id,
    agent_id: agentId,
    kind,
    target_id: targetId,
    operation: kind === "operation" ? "register_service" : null,
    operation_input: null,
    status: "pending",
    created_at: 1_000,
    expires_at: 10_000_000,
    decided_at: null,
  });
  return id;
}

function sendApproval(
  db: Db,
  agentId: AgentId,
  kind: "dedicated" | "personal",
) {
  const address = addressRow({
    address: `${kind}${newId(AddressId).slice(4, 10)}@x.example`,
    kind,
  });
  insertAddress(db, address);
  const outgoingId = newId(OutgoingMailId);
  insertOutgoingMail(db, {
    id: outgoingId,
    agent_id: agentId,
    from_address_id: address.id,
    to: ["friend@example.com"],
    cc: [],
    recipient_count: 1,
    subject: "Secret subject",
    body: "Secret body",
    message_id: "<m@x>",
    reply_to_mail_id: null,
    status: "waiting",
    created_at: 1_000,
    sent_at: null,
    delete_at: null,
  });
  return approval(db, agentId, "send", outgoingId);
}

async function seed(db: Db, locale: Locale = "en") {
  insertUser(db, userRow({ locale }));
  const agent = agentRow({ name: "Muse" });
  insertAgent(db, agent);
  const address = addressRow({ address: "a1@agent.example.com" });
  insertAddress(db, address);
  const code = await putCode(db, {
    addressId: address.id,
    value: "123456",
    from: "no-reply@example.com",
    verified: false,
    receivedAt: 1_000,
    kind: "code",
  });
  return { agent, address, code };
}

describe("noticeMessage", () => {
  it("names the service only where it may be seen, and never the code", async () => {
    const message = await withDb(async (db) => {
      const { agent, code } = await seed(db);
      const id = approval(db, agent.id, "code", code.id);
      return {
        message: noticeMessage(db, "en", {
          kind: "approval_request",
          approval_id: id,
        }),
        id,
      };
    });
    expect(message.message).toEqual({
      title: "Approval needed",
      body: "Muse is asking for a sign-in code from example.com",
      private_body: "Muse is asking for a sign-in code",
      path: `/approvals/${message.id}`,
    });
    expect(JSON.stringify(message)).not.toContain("123456");
  });

  it("tells a send from a personal address apart, and never carries the subject or body", async () => {
    const messages = await withDb(async (db) => {
      const { agent } = await seed(db, "ja");
      const dedicated = sendApproval(db, agent.id, "dedicated");
      const personal = sendApproval(db, agent.id, "personal");
      const operation = approval(db, agent.id, "operation", null);
      return [dedicated, personal, operation].map((id) =>
        noticeMessage(db, "ja", { kind: "approval_request", approval_id: id }),
      );
    });
    expect(messages.map((m) => m?.body)).toEqual([
      "Museがメールを送ろうとしています",
      "Museが、あなたの普段使いのアドレスからメールを送ろうとしています",
      "Museが操作の承認を求めています",
    ]);
    expect(JSON.stringify(messages)).not.toContain("Secret");
  });

  it("says nothing for a request that was already decided", async () => {
    const message = await withDb(async (db) => {
      const { agent } = await seed(db);
      const id = approval(db, agent.id, "operation", null);
      db.run("UPDATE approval_requests SET status = 'approved'");
      return noticeMessage(db, "en", {
        kind: "approval_request",
        approval_id: id,
      });
    });
    expect(message).toBeNull();
  });

  it("makes the stop, quarantine and cut-off notices with their links", async () => {
    const messages = await withDb(async (db) => {
      const { agent } = await seed(db, "ja");
      return {
        agent: agent.id,
        stopped: noticeMessage(db, "ja", {
          kind: "agent_suspended",
          agent_id: agent.id,
          reason: "inactive",
        }),
        quarantine: noticeMessage(db, "ja", {
          kind: "quarantine",
          agent_id: agent.id,
          count: 3,
        }),
        cut: noticeMessage(db, "ja", { kind: "send_disconnected" }),
      };
    });
    expect(messages.stopped).toMatchObject({
      title: "接続を止めました",
      body: "Museの接続を止めました（理由：90日間利用がなかったため自動停止）",
      path: `/agents/${messages.agent}`,
    });
    expect(messages.quarantine).toMatchObject({
      body: "Museが止めたアドレスに、メールが3通届きました",
      path: "/quarantine",
    });
    expect(messages.cut).toMatchObject({
      title: "送れなくなりました",
      path: "/settings?tab=connections",
    });
  });
});

async function newVapidKeys() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  if (!("privateKey" in pair)) throw new Error("Not a key pair.");
  const raw = z
    .instanceof(ArrayBuffer)
    .parse(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = z
    .object({ d: z.string() })
    .parse(await crypto.subtle.exportKey("jwk", pair.privateKey));
  return { public_key: toBase64Url(new Uint8Array(raw)), private_key: jwk.d };
}

/** A browser's subscription keys, as a browser would make them. */
async function browserKeys() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  if (!("privateKey" in pair)) throw new Error("Not a key pair.");
  const raw = z
    .instanceof(ArrayBuffer)
    .parse(await crypto.subtle.exportKey("raw", pair.publicKey));
  return {
    p256dh: toBase64Url(new Uint8Array(raw)),
    auth: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
}

async function addTarget(db: Db, secret: TargetSecret) {
  const id = newId(NotificationTargetId);
  insertNotificationTarget(db, {
    id,
    kind: secret.kind,
    label: secret.kind,
    secret: await sealTargetSecret(TEST_ENCRYPTION_KEY, secret),
    created_at: 1_000,
  });
  return id;
}

const WEBHOOK = "https://discord.com/api/webhooks/123/abc";
const BOT_TOKEN = "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_abc";

/** A fetch that answers each URL as told, and keeps the requests. */
function fakeFetch(statusFor: (url: string) => number) {
  const requests: Request[] = [];
  const fetcher: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return Promise.resolve(
      new Response(null, { status: statusFor(request.url) }),
    );
  };
  return { fetcher, requests };
}

describe("createNotifier", () => {
  it("sends to every target: the service only to the browser, encrypted, and links back", async () => {
    const outcome = await withDb(async (db) => {
      const { agent, code } = await seed(db);
      await addTarget(db, {
        kind: "web_push",
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/x",
          keys: await browserKeys(),
        },
        origin: ORIGIN,
      });
      await addTarget(db, {
        kind: "discord",
        webhook_url: WEBHOOK,
        origin: ORIGIN,
      });
      await addTarget(db, {
        kind: "telegram",
        bot_token: BOT_TOKEN,
        chat_id: "42",
        origin: ORIGIN,
      });
      const id = approval(db, agent.id, "code", code.id);
      const { fetcher, requests } = fakeFetch(() => 200);
      const notifier = createNotifier({
        db,
        clock: new FakeClock(),
        encryption_key: TEST_ENCRYPTION_KEY,
        vapid: await newVapidKeys(),
        fetch: fetcher,
      });
      await notifier.send([{ kind: "approval_request", approval_id: id }]);
      return {
        id,
        requests: await Promise.all(
          requests.map(async (r) => ({ url: r.url, body: await r.text() })),
        ),
      };
    });
    const byHost = new Map(
      outcome.requests.map((r) => [new URL(r.url).hostname, r]),
    );
    const push = byHost.get("fcm.googleapis.com");
    const discord = byHost.get("discord.com");
    const telegram = byHost.get("api.telegram.org");
    expect(push?.body).not.toContain("example.com");
    expect(push?.body).not.toContain("Muse");
    expect(JSON.parse(discord?.body ?? "{}")).toEqual({
      content: `**Approval needed**\nMuse is asking for a sign-in code\n${ORIGIN}/approvals/${outcome.id}`,
      allowed_mentions: { parse: [] },
    });
    expect(telegram?.url).toBe(
      `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
    );
    expect(JSON.parse(telegram?.body ?? "{}")).toMatchObject({
      chat_id: "42",
      text: `Approval needed\nMuse is asking for a sign-in code\n${ORIGIN}/approvals/${outcome.id}`,
    });
    expect(telegram?.body).not.toContain("example.com");
  });

  it("removes a browser that no longer takes notices, and does not throw when a target fails", async () => {
    const left = await withDb(async (db) => {
      const { agent } = await seed(db);
      await addTarget(db, {
        kind: "web_push",
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/gone",
          keys: await browserKeys(),
        },
        origin: ORIGIN,
      });
      await addTarget(db, {
        kind: "discord",
        webhook_url: WEBHOOK,
        origin: ORIGIN,
      });
      const { fetcher } = fakeFetch((url) => (url.includes("fcm") ? 410 : 500));
      const notifier = createNotifier({
        db,
        clock: new FakeClock(),
        encryption_key: TEST_ENCRYPTION_KEY,
        vapid: await newVapidKeys(),
        fetch: fetcher,
      });
      await notifier.send([
        { kind: "agent_suspended", agent_id: agent.id, reason: "self" },
      ]);
      return listNotificationTargets(db).map((t) => t.kind);
    });
    expect(left).toEqual(["discord"]);
  });

  it("escapes markdown in names sent to Discord", async () => {
    const body = await withDb(async (db) => {
      insertUser(db, userRow());
      const agent = agentRow({
        name: "[click](https://evil.example) @everyone",
      });
      insertAgent(db, agent);
      await addTarget(db, {
        kind: "discord",
        webhook_url: WEBHOOK,
        origin: ORIGIN,
      });
      const { fetcher, requests } = fakeFetch(() => 204);
      await createNotifier({
        db,
        clock: new FakeClock(),
        encryption_key: TEST_ENCRYPTION_KEY,
        vapid: null,
        fetch: fetcher,
      }).send([{ kind: "quarantine", agent_id: agent.id, count: 1 }]);
      return requests[0]?.text();
    });
    const content = z
      .object({ content: z.string() })
      .parse(JSON.parse(body ?? "{}")).content;
    expect(content).toContain(
      "\\[click\\]\\(https://evil.example\\) \\@everyone",
    );
  });

  it("sends a test to one target and says whether it was taken", async () => {
    const outcome = await withDb(async (db) => {
      insertUser(db, userRow({ locale: "ja" }));
      const ok = await addTarget(db, {
        kind: "telegram",
        bot_token: BOT_TOKEN,
        chat_id: "@my_channel",
        origin: ORIGIN,
      });
      const browser = await addTarget(db, {
        kind: "web_push",
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/y",
          keys: await browserKeys(),
        },
        origin: ORIGIN,
      });
      const { fetcher, requests } = fakeFetch(() => 200);
      const notifier = createNotifier({
        db,
        clock: new FakeClock(),
        encryption_key: TEST_ENCRYPTION_KEY,
        // Without keys, browser notices cannot be sent.
        vapid: null,
        fetch: fetcher,
      });
      return {
        ok: await notifier.test(ok),
        browser: await notifier.test(browser),
        missing: await notifier.test(newId(NotificationTargetId)),
        text: await requests[0]?.text(),
      };
    });
    expect(outcome).toMatchObject({ ok: true, browser: false, missing: false });
    expect(outcome.text).toContain("試しの通知");
  });

  it("sends nothing when there are no targets", async () => {
    const calls = await withDb(async (db) => {
      const { agent } = await seed(db);
      const { fetcher, requests } = fakeFetch(() => 200);
      await createNotifier({
        db,
        clock: new FakeClock(),
        encryption_key: TEST_ENCRYPTION_KEY,
        vapid: null,
        fetch: fetcher,
      }).send([{ kind: "quarantine", agent_id: agent.id, count: 1 }]);
      return requests.length;
    });
    expect(calls).toBe(0);
  });
});

it("SEC16 skips a hosted browser that expires before the alarm runs", async () => {
  const vapid = await newVapidKeys();
  const subscription = {
    endpoint: "https://fcm.googleapis.com/send/demo",
    keys: await browserKeys(),
  };
  await withDb(async (db) => {
    const clock = new FakeClock();
    const { fetcher, requests } = fakeFetch(() => 201);
    const session = newId(SessionId);
    insertSession(db, {
      id: session,
      token_hash: "hash",
      device_name: "Example",
      last_used_at: clock.now(),
      expires_at: clock.now() + 1000,
    });
    const target = await addTarget(db, {
      kind: "web_push",
      subscription,
      origin: ORIGIN,
    });
    attachBrowser(db, session, target, clock.now());
    const notifier = createNotifier({
      db,
      clock,
      hosted: true,
      encryption_key: TEST_ENCRYPTION_KEY,
      vapid,
      fetch: fetcher,
    });
    expect(await notifier.test(target)).toBe(true);
    clock.advance(1000);
    expect(await notifier.test(target)).toBe(false);
    expect(requests).toHaveLength(1);
  });
});
