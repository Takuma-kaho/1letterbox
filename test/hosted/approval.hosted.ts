// Sign synthetic messages locally and supply only the test domain's DNS record.
import { newSigningKey, signMail } from "../helpers/dkim";
import { verifyMail } from "../../src/ops/receive/verify-mail";
import { env } from "cloudflare:workers";
import { rotateMailKey } from "../../src/store/mail-keys";
import { runInDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { storeName } from "../../src/store/data-store";
import { receiveMail } from "../../src/ops/receive/receive-mail";
import { hostedStage } from "../../src/ops/receive/hosted-jobs";
import { STAGES } from "../../src/pipeline/stages";
import { HostedJob } from "../../src/shared/mail-job";
import { systemClock } from "../../src/shared/clock";
import { personalKey } from "../../src/store/personal-key";
import { insertNotificationTarget } from "../../src/store/notification-targets";
import {
  createNotifier,
  sealTargetSecret,
} from "../../src/ops/notifications/notify";
import {
  AddressId,
  ApprovalId,
  NotificationTargetId,
  newId,
} from "../../src/shared/ids";
import { callTool, toolContentOf } from "../helpers/app";
import { rawMailStream } from "../helpers/mail";
import { account, api, personal, setup } from "./fixtures";

beforeAll(async () => {
  await setup();
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function mailbox() {
  const a = await account("Agent");
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  const run = (operation: string, input: unknown) =>
    stub.execute({
      channel: "mcp",
      credential: { method: "key", key: a.key },
      operation,
      input,
    });
  const { address, address_id } = z
    .object({
      result: z.object({
        data: z.object({ address: z.string(), address_id: AddressId }),
      }),
    })
    .parse(await run("create_address", { request_key: "issue-001" }))
    .result.data;
  return {
    ...a,
    stub,
    run,
    address,
    address_id,
    code: () => run("get_code", { address_id, request_key: "sample-key" }),
    remaining: () =>
      personal(
        a.id,
        (db) =>
          db.all(z.object({ id: z.string() }), "SELECT id FROM codes").length,
      ),
  };
}
type Box = Awaited<ReturnType<typeof mailbox>>;
async function receive(
  a: Box,
  verified: boolean,
  body = "Your verification code is 426831.",
) {
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  const offset = send.mock.calls.length;
  const headers = [
    "From: notice@example.net",
    "To: " + a.address,
    "Subject: Example receipt",
    "Message-ID: <unique@example.net>",
  ];
  const key = verified ? await newSigningKey() : null;
  const raw = key
    ? new TextDecoder().decode(
        await signMail({
          key,
          headers,
          body: body + "\r\n",
          tags: "v=1; a=ed25519-sha256; c=relaxed/relaxed; d=example.net; s=test; h=from:to:subject:message-id;",
        }),
      )
    : [...headers, "", body, ""].join("\r\n");
  expect(
    await receiveMail(env, { to: a.address, raw: rawMailStream(raw) }),
  ).toEqual({ kind: "accepted" });
  const first = HostedJob.parse(send.mock.calls[offset]?.[0]);
  const rawObject = await env.FILES.get(a.id + "/" + first.receipt_id + "/raw");
  expect(
    new TextDecoder().decode(await rawObject!.arrayBuffer()),
  ).not.toContain("Example receipt");
  await hostedStage(env, first, async (scoped, job, lease) => {
    const next = await verifyMail(
      scoped,
      job,
      {
        clock: systemClock,
        lookupTxt: (name) =>
          Promise.resolve(
            key && name === "test._domainkey.example.net" ? [key.record] : null,
          ),
      },
      lease,
    );
    expect(next.sender_verified).toBe(verified);
    return next;
  });
  await hostedStage(env, send.mock.calls[offset + 1]?.[0], STAGES.store);
  await hostedStage(env, send.mock.calls[offset + 2]?.[0], STAGES.notify);
  return first.receipt_id;
}

async function approval(a: Box) {
  const item = async () =>
    personal(a.id, (db) =>
      db.first(
        z.object({ id: ApprovalId }),
        "SELECT id FROM approval_requests WHERE status='pending'",
      ),
    );
  await vi.waitFor(async () => expect(await item()).not.toBeNull());
  return { approval_id: (await item())!.id };
}

it.each([false, true])(
  "SEC20 wakes the correct waiter, gives a code once and retains the original (rotate=%s)",
  async (rotate) => {
    const a = await mailbox(),
      b = await mailbox();
    const pending = a.code();
    await vi.waitFor(async () =>
      expect(
        await personal(a.id, (db) =>
          db.first(
            z.object({ id: z.string() }),
            "SELECT id FROM waits WHERE status='waiting_arrival'",
          ),
        ),
      ).not.toBeNull(),
    );
    if (rotate)
      await runInDurableObject(a.stub, async (_, state) => {
        expect(await rotateMailKey(state.storage, env, a.id)).toBe(2);
      });
    const id = await receive(a, true);
    expect(await pending).toMatchObject({
      result: { status: "ok", data: { value: "426831" } },
    });
    expect(JSON.stringify(await a.code())).not.toContain("426831");
    expect(await a.remaining()).toBe(0);
    expect(
      await (await api(a.token, "read_any_mail", { mail_id: id })).text(),
    ).toContain("426831");
    expect(
      await (await api(b.token, "read_any_mail", { mail_id: id })).text(),
    ).not.toContain("426831");
    const stored = await personal(a.id, (db) =>
      ["mails", "waits", "request_keys", "audit_logs"].map((table) =>
        db.all(z.record(z.string(), z.unknown()), "SELECT * FROM " + table),
      ),
    );
    expect(JSON.stringify(stored)).not.toMatch(
      /426831|Example receipt|example\.net|verification code/,
    );
  },
);

it("SEC20 returns a verified login link through the hosted MCP entry", async () => {
  const a = await mailbox();
  const link = "https://example.net/login?token=synthetic";
  await receive(a, true, "Sign in: " + link);
  const reply = toolContentOf(
    await callTool(a.key, "get_code", {
      address_id: a.address_id,
      request_key: "login-example",
    }),
  );
  expect(JSON.stringify(reply.structured)).toContain(link);
  expect(await a.remaining()).toBe(0);
});

it.each(["approve", "reject", "expire", "revoke"] as const)(
  "SEC16 handles %s while an unverified code is waiting",
  async (decision) => {
    const a = await mailbox();
    const mail_id = await receive(a, false);
    const pending = a.code();
    const input = await approval(a);
    const text = await (await api(a.token, "list_approvals")).text();
    expect(text).toContain("example.net");
    expect(text).not.toContain("426831");
    const detail = await (
      await api(a.token, "read_any_mail", { mail_id })
    ).json();
    expect(detail).toMatchObject({
      data: {
        pending_approval: {
          ...input,
          service: "example.net",
          address: a.address,
          sender_verified: false,
        },
      },
    });

    if (decision === "expire") {
      await personal(a.id, (db) =>
        db.transaction(() => {
          db.run("UPDATE approval_requests SET expires_at=1");
          db.run("UPDATE codes SET expires_at=1");
        }),
      );
      await runDurableObjectAlarm(a.stub);
    } else {
      if (decision === "revoke")
        await personal(a.id, (db) =>
          db.run("DELETE FROM agent_credentials WHERE id=?", a.credential.id),
        );
      expect(
        await (
          await api(
            a.token,
            decision === "reject" ? "reject" : "approve",
            input,
          )
        ).json(),
      ).toMatchObject({ status: decision === "reject" ? "rejected" : "ok" });
    }
    const outcome = await pending;
    if (decision === "approve")
      expect(outcome).toMatchObject({
        result: { status: "ok", data: { value: "426831" } },
      });
    else {
      expect(JSON.stringify(outcome)).not.toContain("426831");
      expect(outcome).toMatchObject({
        result: {
          status:
            decision === "reject"
              ? "rejected"
              : decision === "expire"
                ? "expired"
                : "suspended",
        },
      });
    }
    if (decision !== "revoke") expect(await a.remaining()).toBe(0);
  },
);

it.each([false, true])(
  "SEC20 releases encrypted quarantine without renewing an expired code (old=%s)",
  async (old) => {
    const a = await mailbox();
    const write = async (op: string, input: unknown) =>
      expect(await (await api(a.token, op, input)).json()).toMatchObject({
        status: "ok",
      });
    await write("pause_address", {
      address_id: a.address_id,
      request_key: "pause-001",
    });
    const mail_id = await receive(a, true);
    expect(await a.remaining()).toBe(0);
    await write("resume_address", {
      address_id: a.address_id,
      request_key: "resume-001",
    });
    await write("discard_quarantined", { mail_id });
    await write("restore_quarantined", { mail_id });
    if (old) {
      await personal(a.id, (db) =>
        db.run("UPDATE mails SET received_at=1 WHERE id=?", mail_id),
      );
      // An unreadable raw object would fail decryption if release fetched it.
      await env.FILES.put(a.id + "/" + mail_id + "/raw", "unreadable");
    }
    await write("release_quarantined", { mail_id });
    expect(await a.remaining()).toBe(old ? 0 : 1);
    if (!old)
      expect(await a.code()).toMatchObject({
        result: { status: "ok", data: { value: "426831" } },
      });
  },
);

it("SEC16 applies hide, trash and restore to encrypted agent reads and lists", async () => {
  const a = await mailbox();
  const mail_id = await receive(a, true, "A synthetic note.");
  const check = async (visible: boolean) => {
    expect(
      JSON.stringify(await a.run("list_mails", {})).includes("Example receipt"),
    ).toBe(visible);
    expect(
      JSON.stringify(await a.run("read_mail", { mail_id })).includes(
        "A synthetic note.",
      ),
    ).toBe(visible);
  };
  await check(true);
  for (const [op, input, visible] of [
    ["set_mail_hidden", { mail_id, hidden: true }, false],
    ["set_mail_hidden", { mail_id, hidden: false }, true],
    ["delete_mail", { mail_id }, false],
    ["restore_mail", { mail_id }, true],
  ] as const) {
    expect(await (await api(a.token, op, input)).json()).toMatchObject({
      status: "ok",
    });
    await check(visible);
  }
});

it("SEC16 sends an approval notice only to its owner's target without mail contents", async () => {
  const a = await mailbox(),
    b = await mailbox();
  await receive(a, false);
  const pending = a.code();
  const input = await approval(a);
  const delivered: { target: string; body: string }[] = [];
  // Install targets only after the request is waiting. Use an in-memory transport.
  for (const [box, token] of [
    [b, "other"],
    [a, "owner"],
  ] as const) {
    await personal(box.id, async (db, kv) => {
      const encryption_key = await personalKey(kv, env, box.id);
      const id = newId(NotificationTargetId);
      const secret = await sealTargetSecret(encryption_key, {
        kind: "discord",
        webhook_url: "https://discord.com/api/webhooks/123/" + token,
        origin: "https://app.example",
      });
      insertNotificationTarget(db, {
        id,
        kind: "discord",
        label: "Test",
        secret,
        created_at: 1,
      });
      const notifier = createNotifier({
        db,
        hosted: true,
        clock: systemClock,
        encryption_key,
        vapid: null,
        fetch: (url, init) => {
          delivered.push({
            target: z.string().parse(url),
            body: z.string().parse(init?.body),
          });
          return Promise.resolve(new Response(null, { status: 204 }));
        },
      });
      await notifier.send([{ kind: "approval_request", ...input }]);
      db.run("DELETE FROM notification_targets WHERE id=?", id);
    });
  }
  await api(a.token, "reject", input);
  await pending;
  expect(delivered).toHaveLength(1);
  expect(delivered[0]?.target).toMatch(/\/owner$/);
  expect(delivered[0]?.body).toContain(input.approval_id);
  expect(delivered[0]?.body).not.toMatch(
    /426831|Example receipt|notice@example|verification code is/,
  );
});

it("SEC20 reclassifies existing and future hosted mail with a private per-owner sender rule", async () => {
  const a = await mailbox(),
    b = await mailbox();
  const first = await receive(a, true, "First receipt.");
  const other = await receive(b, true, "Independent receipt.");
  const rule = (kind: string | null) => ({
    sender: "Notice@EXAMPLE.NET",
    kind,
    request_key: "classify-test",
  });
  const change = async (kind: string | null) =>
    expect(
      await (await api(a.token, "set_sender_kind", rule(kind))).json(),
    ).toMatchObject({ status: "ok" });
  const check = async (box: Box, mail_id: string, kind: string) =>
    expect(
      await (await api(box.token, "read_any_mail", { mail_id })).json(),
    ).toMatchObject({ data: { kind } });
  await change("promo");
  await check(a, first, "promo");
  await check(b, other, "other");
  await personal(a.id, (db) => {
    expect(
      db.first(
        z.object({ sender: z.string() }),
        "SELECT sender FROM sender_kinds",
      )?.sender,
    ).toMatch(/^[a-f0-9]{64}$/);
    expect(
      db.first(
        z.object({ from_address: z.string() }),
        "SELECT from_address FROM mails",
      )?.from_address,
    ).toBe("");
  });
  await runInDurableObject(a.stub, (_, state) =>
    rotateMailKey(state.storage, env, a.id),
  );
  const next = await receive(a, true, "Second receipt.");
  await check(a, next, "promo");
  await change("personal");
  await check(a, first, "personal");
  await check(a, next, "personal");
  await change(null);
  await check(a, await receive(a, true, "Last receipt."), "other");
  await personal(a.id, (db) =>
    expect(
      db.first(
        z.object({ tag: z.string() }),
        "SELECT tag FROM sender_kind_boxes",
      ),
    ).toBeNull(),
  );
  expect(await a.run("set_sender_kind", rule("promo"))).toMatchObject({
    result: { status: "not_available" },
  });
});

it.each([false, true])(
  "delivers approved hosted mail once even when the provider times out (%s)",
  async (timeout) => {
    const a = await mailbox(),
      b = await mailbox();
    if (!env.EMAIL) throw Error("Missing email binding");
    const sent = vi.spyOn(env.EMAIL, "send");
    if (timeout) sent.mockRejectedValue(new Error("temporary timeout"));
    else sent.mockResolvedValue({ messageId: "sent@example.net" });
    const input = {
      from_address_id: a.address_id,
      to: ["notice@example.net"],
      subject: "Re: Example receipt",
      body: "hello recipient",
      request_key: "hosted-send-0001",
      attachments: [
        { name: "hello.txt", type: "text/plain", content_base64: btoa("hi") },
      ],
    };
    const pending = a.run("send_mail", input);
    const choice = await approval(a);
    const preview = await (await api(a.token, "list_approvals")).text();
    expect(preview).toContain("Re: Example receipt");
    expect(preview).toContain("hello.txt");
    expect(await (await api(b.token, "list_approvals")).text()).not.toContain(
      "Re: Example receipt",
    );
    const result = await (await api(a.token, "approve", choice)).json();
    expect(result).toMatchObject({ status: timeout ? "send_failed" : "ok" });
    expect(await pending).toMatchObject({
      result: { status: timeout ? "send_failed" : "ok" },
    });
    await a.run("send_mail", input);
    await api(a.token, "approve", choice);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({
        to: input.to,
        subject: input.subject,
        text: input.body,
      }),
    );
    const list = await (
      await api(a.token, "list_all_mails", { tab: "sent", query: "receipt" })
    ).text();
    expect(list).toContain("Re: Example receipt");
    expect(list).toContain(timeout ? "unknown" : "sent");
    const reply = await receive(a, true, "Thank you");
    const match = await personal(a.id, (db) =>
      db.first(
        z.object({ id: z.string().nullable() }),
        "SELECT reply_to_outgoing_id id FROM mails WHERE id=?",
        reply,
      ),
    );
    if (timeout) expect(match?.id).toBeNull();
    else expect(match?.id).toBeTruthy();
  },
);
