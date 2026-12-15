// Local hosted bindings. Stub only signature verification for the trusted case.
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { storeName } from "../../src/store/data-store";
import { receiveMail } from "../../src/ops/receive/receive-mail";
import { hostedStage } from "../../src/ops/receive/hosted-jobs";
import { STAGES } from "../../src/pipeline/stages";
import { HostedJob } from "../../src/shared/mail-job";
import { AddressId, ApprovalId } from "../../src/shared/ids";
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
  const raw =
    "From: notice@example.net\r\nSubject: Example receipt\r\nMessage-ID: <unique@example.net>\r\n\r\n" +
    body +
    "\r\n";
  expect(
    await receiveMail(env, { to: a.address, raw: rawMailStream(raw) }),
  ).toEqual({ kind: "accepted" });
  const first = HostedJob.parse(send.mock.calls[offset]?.[0]);
  const rawObject = await env.FILES.get(a.id + "/" + first.receipt_id + "/raw");
  expect(
    new TextDecoder().decode(await rawObject!.arrayBuffer()),
  ).not.toContain("Example receipt");
  await hostedStage(
    env,
    first,
    verified
      ? (_env, job) =>
          Promise.resolve({
            ...job,
            stage: "store" as const,
            sender_verified: true,
          })
      : STAGES.verify,
  );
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

it("SEC20 wakes the correct waiter, gives a verified code once and retains only the owner's original", async () => {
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
});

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
    await receive(a, false);
    const pending = a.code();
    const input = await approval(a);
    const text = await (await api(a.token, "list_approvals")).text();
    expect(text).toContain("example.net");
    expect(text).not.toContain("426831");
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
    if (old)
      await personal(a.id, (db) =>
        db.run("UPDATE mails SET received_at=1 WHERE id=?", mail_id),
      );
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
