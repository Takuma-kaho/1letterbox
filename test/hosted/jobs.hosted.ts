// Hosted queue messages and alarms, using the real local storage bindings.
import { env } from "cloudflare:workers";
import {
  runInDurableObject,
  runDurableObjectAlarm,
  createMessageBatch,
} from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { directory, routeHash } from "../../src/store/directory";
import { insertAddress } from "../../src/store/addresses";
import { openDb } from "../../src/store/db";
import {
  queueSweep,
  sweepFiles,
  nextSweep,
} from "../../src/ops/receive/receipt-cleanup";
import { receiptDeadline, type Receipt } from "../../src/store/receipts";
import { MailId } from "../../src/shared/ids";
import {
  findMail,
  insertMail,
  listAttachmentsByMail,
} from "../../src/store/mails";
import { storeName } from "../../src/store/data-store";
import { receiveMail } from "../../src/ops/receive/receive-mail";
import { hostedStage } from "../../src/ops/receive/hosted-jobs";
import { STAGES } from "../../src/pipeline/stages";
import { handleQueueBatch } from "../../src/pipeline/handle-queue-batch";
import { HostedJob } from "../../src/shared/mail-job";
import {
  findMailConnection,
  disconnectMailConnection,
  restartMailConnection,
  insertMailConnection,
} from "../../src/store/mail-connections";
import { newId, MailConnectionId, randomPart } from "../../src/shared/ids";
import { systemClock } from "../../src/shared/clock";
import * as logger from "../../src/shared/logger";
import { mcpRequest } from "../helpers/app";
import { rawMailStream } from "../helpers/mail";
import { addressRow, mailRow } from "../helpers/rows";
import { account, api, personal, setup } from "./fixtures";

beforeAll(async () => {
  await setup();
});
afterEach(() => {
  vi.restoreAllMocks();
});
async function inbox() {
  const a = await account("mail");
  const address = addressRow({
    address: randomPart(10) + "@agent.example.com",
  });
  await personal(a.id, (db) => insertAddress(db, address));
  await directory(env)
    .db.prepare("INSERT INTO address_routes VALUES (?,?, 'active')")
    .bind(await routeHash(env, "recipient", address.address), a.id)
    .run();
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  return { ...a, address, stub };
}
async function accept(to: string) {
  return receiveMail(env, {
    to,
    raw: rawMailStream(
      "From: test@example.net\r\nTo: unrelated@example.net\r\nSubject: Synthetic\r\n\r\nYour verification code is 123456.\r\n",
    ),
  });
}
async function deliver(body: unknown) {
  await handleQueueBatch(
    createMessageBatch("mail", [
      { id: randomPart(12), attempts: 1, body, timestamp: systemClock.now() },
    ]),
    env,
    STAGES,
  );
}
it("SEC15 routes by envelope only and never trusts a substituted receipt or repeated stage", async () => {
  const a = await inbox(),
    b = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  expect((await accept("unknown@agent.example.com")).kind).toBe("refused");
  expect((await accept(a.address.address)).kind).toBe("accepted");
  const first = HostedJob.parse(send.mock.calls[0]?.[0]);
  expect(first).toMatchObject({
    stage: "verify",
    user_id: a.id,
  });
  await deliver({ ...first, user_id: b.id });
  await deliver({ ...first, stage: "store" });
  await deliver({ ...first, raw_key: "foreign" });
  expect(send).toHaveBeenCalledTimes(1);
  await Promise.all([deliver(first), deliver(first)]);
  expect(send).toHaveBeenCalledTimes(2);
  const store = HostedJob.parse(send.mock.calls[1]?.[0]);
  expect(store.stage).toBe("store");
  await deliver(store);
  await deliver(store);
  expect(send).toHaveBeenCalledTimes(3);
  const last = HostedJob.parse(send.mock.calls[2]?.[0]);
  expect(last.stage).toBe("notify");
  await deliver(last);
  expect(
    await personal(a.id, (db) => findMail(db, first.receipt_id)?.subject),
  ).toBe("");
  expect(
    await (await api(a.token, "list_all_mails", { query: "sYnTh" })).text(),
  ).toContain("Synthetic");
  const detail = await (
    await api(a.token, "read_any_mail", { mail_id: first.receipt_id })
  ).text();
  expect(detail).toContain("123456");
  expect(detail).toContain("test@example.net");
  expect(
    await personal(b.id, (db) => findMail(db, first.receipt_id)),
  ).toBeNull();
  expect(
    await runInDurableObject(a.stub, (_, state) =>
      state.storage.kv.get("job:" + first.receipt_id),
    ),
  ).toBeUndefined();
});
it("SEC17 releases a failed lease and refuses work after account closure", async () => {
  const a = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  const msg = HostedJob.parse(send.mock.calls[0]?.[0]);
  const fail = vi.fn(() => {
    return Promise.reject(new Error("retry"));
  });
  await expect(hostedStage(env, msg, fail)).rejects.toThrow();
  await expect(hostedStage(env, msg, fail)).rejects.toThrow();
  await directory(env)
    .db.prepare("UPDATE accounts SET status='closed' WHERE user_id=?")
    .bind(a.id)
    .run();
  await hostedStage(env, msg, fail);
  expect(fail).toHaveBeenCalledTimes(2);
});
it("SEC15 moves the alarm earlier and cleans up only the owning account", async () => {
  const a = await inbox(),
    b = await inbox();
  const now = systemClock.now();
  const first = mailRow({
    address_id: a.address.id,
    delete_at: now + 30000,
    raw_key: a.id + "/old/raw",
  });
  const other = mailRow({
    address_id: b.address.id,
    delete_at: now - 1,
    raw_key: b.id + "/old/raw",
  });
  await personal(a.id, (db) => insertMail(db, first));
  await personal(b.id, (db) => insertMail(db, other));
  await env.FILES.put(first.raw_key, "first");
  await env.FILES.put(other.raw_key, "other");
  await runInDurableObject(a.stub, (_, state) =>
    state.storage.setAlarm(now + 90000),
  );
  expect((await api(a.token)).status).toBe(200);
  const alarm = () =>
    runInDurableObject(a.stub, (_, state) => state.storage.getAlarm());
  expect(await alarm()).toBeLessThanOrEqual(now + 30000);
  await personal(a.id, (db) => {
    db.run("UPDATE mails SET delete_at=?", now - 1);
  });
  expect(await runDurableObjectAlarm(a.stub)).toBe(true);
  expect(await env.FILES.get(first.raw_key)).toBeNull();
  expect(await env.FILES.get(other.raw_key)).not.toBeNull();
  expect(await alarm()).toBeGreaterThan(now);
});

it("keeps the same receipt if submitting the first message fails", async () => {
  const a = await inbox();
  const send = vi
    .spyOn(env.MAIL_QUEUE, "send")
    .mockRejectedValueOnce(new Error("offline"));
  expect(await accept(a.address.address)).toEqual({ kind: "accepted" });
  const first = HostedJob.parse(send.mock.calls[0]?.[0]);
  expect(
    await runInDurableObject(a.stub, (_, state) =>
      state.storage.kv.get("job:" + first.receipt_id),
    ),
  ).toMatchObject({ job: { mail_id: first.receipt_id, stage: "verify" } });
  expect(
    await runInDurableObject(a.stub, (_, state) => state.storage.getAlarm()),
  ).not.toBeNull();
});

it("SEC17 rejects a replay after the directory withdraws an address", async () => {
  const a = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  const msg = HostedJob.parse(send.mock.calls[0]?.[0]);
  await directory(env)
    .db.prepare("UPDATE address_routes SET status='reserved' WHERE user_id=?")
    .bind(a.id)
    .run();
  const run = vi.fn(() => Promise.resolve(null));
  await hostedStage(env, msg, run);
  expect(run).not.toHaveBeenCalled();
  await personal(a.id, (db) => db.run("UPDATE addresses SET status='deleted'"));
  await hostedStage(env, msg, run);
  expect(run).not.toHaveBeenCalled();
});

it("SEC17 recovers a stalled receipt, expires grants and caps failed retries", async () => {
  const a = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  const msg = HostedJob.parse(send.mock.calls[0]?.[0]);
  const key = "job:" + msg.receipt_id;
  async function due(attempts: number) {
    await runInDurableObject(a.stub, (_, state) => {
      const kv = state.storage.kv;
      kv.put(key, {
        ...kv.get<object>(key),
        retry_at: 1,
        attempts,
        lease: "stalled",
      });
      kv.put("daily", 1);
      kv.put("hourly", 1);
      kv.put("grant:expired", { expires: 1 });
      kv.put("grant:current", { expires: systemClock.now() + 60000 });
    });
    expect(await runDurableObjectAlarm(a.stub)).toBe(true);
    return runInDurableObject(a.stub, (_, state) => {
      const kv = state.storage.kv;
      expect(kv.get("grant:expired")).toBeUndefined();
      expect(kv.get("grant:current")).toBeDefined();
      return kv.get(key);
    });
  }
  expect(await due(1)).toMatchObject({ attempts: 1 });
  expect(send.mock.calls[1]?.[0]).toEqual(msg);
  const folder = a.id + "/" + msg.receipt_id + "/";
  await env.FILES.put(folder + "partial", "partial");
  expect(await due(4)).toBeUndefined();
  expect((await env.FILES.list({ prefix: folder })).objects).toHaveLength(0);
  expect(send).toHaveBeenCalledTimes(2);
});

async function forwardedInbox() {
  const a = await inbox();
  const connection = newId(MailConnectionId);
  const personalAddress = addressRow({
    address: "me@example.net",
    kind: "personal",
  });
  await personal(a.id, (db) => {
    insertAddress(db, personalAddress);
    insertMailConnection(db, {
      id: connection,
      address_id: personalAddress.id,
      mail_service: "gmail",
      forward_address: a.address.address,
      confirm_code: null,
      status: "connected",
      last_received_at: null,
      send_method: null,
      send_secret: null,
      send_account: null,
      send_status: "not_connected",
      created_at: 1,
    });
  });
  return { ...a, connection };
}

async function expectCancelled(
  a: Awaited<ReturnType<typeof inbox>>,
  msg: HostedJob,
) {
  const key = "job:" + msg.receipt_id;
  await personal(a.id, (_, kv) => {
    const receipt = kv.get<Receipt>(key);
    if (receipt) kv.put(key, { ...receipt, retry_at: 1 });
  });
  expect(await runDurableObjectAlarm(a.stub)).toBe(true);
  expect(await personal(a.id, (_, kv) => kv.get(key))).toBeUndefined();
  expect(await env.FILES.get(a.id + "/" + msg.receipt_id + "/raw")).toBeNull();
  const home = await api(a.token, "get_home_summary");
  expect(home.status).toBe(200);
  expect(await home.text()).not.toContain("W10");
}

it("SEC21 stops on a disconnected forwarding alias before the next stage", async () => {
  const a = await forwardedInbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  await deliver(send.mock.calls[0]?.[0]);
  expect(send).toHaveBeenCalledTimes(2);
  await personal(a.id, (db) =>
    db.run("UPDATE mail_connections SET status='disconnected'"),
  );
  const msg = HostedJob.parse(send.mock.calls[1]?.[0]);
  await deliver(msg);
  await expectCancelled(a, msg);
  expect(send).toHaveBeenCalledTimes(2);
});

it("SEC20 cancels a deleted target even at expiry but keeps a paused mailbox", async () => {
  const a = await inbox(),
    b = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  await accept(b.address.address);
  const deleted = HostedJob.parse(send.mock.calls[0]?.[0]);
  const paused = HostedJob.parse(send.mock.calls[1]?.[0]);
  await personal(a.id, (db, kv) => {
    db.run("UPDATE addresses SET status='deleted'");
    const key = "job:" + deleted.receipt_id;
    const r = kv.get<Receipt>(key);
    if (!r) throw new Error("Missing receipt");
    r.job.received_at = systemClock.now() - 86400000;
    kv.put(key, r);
  });
  await expectCancelled(a, deleted);
  await personal(b.id, (db, kv) => {
    db.run("UPDATE addresses SET status='paused'");
    const key = "job:" + paused.receipt_id;
    kv.put(key, { ...kv.get<Receipt>(key), retry_at: 1 });
  });
  await runDurableObjectAlarm(b.stub);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[2]?.[0]).toEqual(paused);
});

it("SEC21 never transfers an old receipt to a reconnected alias with the same connection ID", async () => {
  const a = await forwardedInbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  await deliver(send.mock.calls[0]?.[0]);
  const old = HostedJob.parse(send.mock.calls[1]?.[0]);
  const replacement = randomPart(10) + "@agent.example.com";
  await personal(a.id, (db) => {
    disconnectMailConnection(db, a.connection);
    restartMailConnection(db, a.connection, replacement);
  });
  await directory(env)
    .db.prepare("UPDATE address_routes SET lookup=? WHERE user_id=?")
    .bind(await routeHash(env, "recipient", replacement), a.id)
    .run();
  await deliver(old);
  expect(await personal(a.id, (db) => findMail(db, old.receipt_id))).toBeNull();
  await expectCancelled(a, old);
  expect(send).toHaveBeenCalledTimes(2);
  expect((await accept(replacement)).kind).toBe("accepted");
  const fresh = HostedJob.parse(send.mock.calls[2]?.[0]);
  await deliver(fresh);
  const store = HostedJob.parse(send.mock.calls[3]?.[0]);
  await personal(a.id, (_, kv) => {
    const key = "job:" + store.receipt_id;
    kv.put(key, { ...kv.get<Receipt>(key), retry_at: 1 });
  });
  await runDurableObjectAlarm(a.stub);
  expect(send.mock.calls[4]?.[0]).toEqual(store);
  await deliver(store);
  expect(
    await personal(a.id, (db) => findMail(db, store.receipt_id)),
  ).not.toBeNull();
});

it("SEC21 rejects an old confirmation and verification completing during a reconnect", async () => {
  const a = await forwardedInbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  const decision = await a.stub.decideRecipient(a.address.address);
  if (decision.kind !== "accept" || !decision.connection)
    throw new Error("Missing connection");
  await accept(a.address.address);
  const msg = HostedJob.parse(send.mock.calls[0]?.[0]);
  const job = await a.stub.claimStage(msg, "first");
  if (!job) throw new Error("Missing job");
  await personal(a.id, (db) =>
    restartMailConnection(db, a.connection, "other@agent.example.com"),
  );
  await a.stub.markConnectionReceived(
    a.connection,
    systemClock.now(),
    msg.receipt_id,
    "first",
  );
  expect(
    await a.stub.saveConfirmCode(
      a.connection,
      new ArrayBuffer(1),
      decision.connection.version,
    ),
  ).toBe(false);
  expect(await a.stub.registerReceipt(job, decision.connection.version)).toBe(
    false,
  );
  expect(
    await a.stub.finishStage(msg, "first", { ...job, stage: "store" }),
  ).toBe(false);
  expect(
    await personal(a.id, (db) => findMailConnection(db, a.connection)),
  ).toMatchObject({
    status: "waiting_confirm",
    confirm_code: null,
    last_received_at: null,
  });
  await expectCancelled(a, msg);
  expect(send).toHaveBeenCalledTimes(1);
});

it("SEC20 preserves already stored mail when a pending notification is cancelled", async () => {
  const a = await forwardedInbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  await deliver(send.mock.calls[0]?.[0]);
  await deliver(send.mock.calls[1]?.[0]);
  const msg = HostedJob.parse(send.mock.calls[2]?.[0]);
  expect(msg.stage).toBe("notify");
  const key = "job:" + msg.receipt_id;
  await personal(a.id, (db, kv) => {
    disconnectMailConnection(db, a.connection);
    kv.put(key, { ...kv.get<Receipt>(key), retry_at: 1 });
  });
  await runDurableObjectAlarm(a.stub);
  expect(await personal(a.id, (_, kv) => kv.get(key))).toBeUndefined();
  expect(
    await personal(a.id, (db) => findMail(db, msg.receipt_id)),
  ).not.toBeNull();
  expect(
    await env.FILES.get(a.id + "/" + msg.receipt_id + "/raw"),
  ).not.toBeNull();
  expect(send).toHaveBeenCalledTimes(3);
});

it("SEC20 removes stale uploads after a failed commit followed by a successful retry", async () => {
  const a = await inbox(),
    b = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  const raw = [
    "From: test@example.net",
    'Content-Type: multipart/mixed; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain",
    "",
    "message",
    "--b",
    "Content-Type: text/plain; name=note.txt",
    "Content-Disposition: attachment; filename=note.txt",
    "",
    "contents",
    "--b--",
    "",
  ].join("\r\n");
  await receiveMail(env, { to: a.address.address, raw: rawMailStream(raw) });
  await deliver(send.mock.calls[0]?.[0]);
  const msg = HostedJob.parse(send.mock.calls[1]?.[0]);
  const id = msg.receipt_id,
    prefix = a.id + "/" + id + "/";
  const foreign = b.id + "/" + id + "/raw";
  await env.FILES.put(foreign, "another account");
  await personal(a.id, (db) =>
    db.run(
      "CREATE TRIGGER fail_once BEFORE INSERT ON mails BEGIN SELECT RAISE(ABORT, 'offline'); END",
    ),
  );
  await deliver(msg);
  const before = (await env.FILES.list({ prefix })).objects.map((o) => o.key);
  expect(before).toHaveLength(2);
  await personal(a.id, (db) => db.run("DROP TRIGGER fail_once"));
  await deliver(msg);
  const live = await personal(a.id, (db) =>
    listAttachmentsByMail(db, id).map((f) => f.content_key),
  );
  expect(live).toHaveLength(1);
  expect(before).not.toContain(live[0]);
  await runDurableObjectAlarm(a.stub);
  expect(
    (await env.FILES.list({ prefix })).objects.map((o) => o.key).sort(),
  ).toEqual([prefix + "raw", ...live].sort());
  expect(await env.FILES.get(foreign)).not.toBeNull();
});

it("SEC20 expires an unregistered intake at 24 hours even if its next retry is later", async () => {
  const a = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  const msg = HostedJob.parse(send.mock.calls[0]?.[0]);
  const key = "job:" + msg.receipt_id;
  const raw = await runInDurableObject(a.stub, (_, state) => {
    const kv = state.storage.kv;
    const r = kv.get<Receipt>(key);
    if (!r) throw new Error("Missing receipt");
    const now = systemClock.now();
    r.job.received_at = now - 86400000;
    expect(receiptDeadline(r.job)).toBe(now);
    kv.put(key, r);
    return r.job.raw_key;
  });
  expect(await a.stub.claimStage(msg, "late")).toBeNull();
  await runDurableObjectAlarm(a.stub);
  expect(await env.FILES.get(raw)).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it("SEC20 retries a failed cleanup and follows all list pages", async () => {
  const a = await inbox();
  const id = newId(MailId),
    prefix = a.id + "/" + id + "/";
  await env.FILES.put(prefix + "one", "part");
  await env.FILES.put(prefix + "two", "part");
  await runInDurableObject(a.stub, async (_, state) => {
    const kv = state.storage.kv,
      db = openDb(state.storage);
    const erase = vi
      .fn((keys: string | string[]) => env.FILES.delete(keys))
      .mockRejectedValueOnce(new Error("busy"));
    const files = {
      list: (options?: R2ListOptions) =>
        env.FILES.list({ ...options, limit: 1 }),
      delete: erase,
    };
    queueSweep(kv, id, 1);
    await sweepFiles(kv, db, files, a.id, 1);
    const next = nextSweep(kv);
    expect(next).toBe(60001);
    await sweepFiles(kv, db, files, a.id, next - 1);
    expect(erase).toHaveBeenCalledTimes(1);
    await sweepFiles(kv, db, files, a.id, next);
    expect(nextSweep(kv)).toBe(Infinity);
  });
  expect((await env.FILES.list({ prefix })).objects).toHaveLength(0);
});

it("SEC17 isolates failed sends, keeps a wakeup and does not charge queue delays as executions", async () => {
  const a = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  await accept(a.address.address);
  const due = () =>
    runInDurableObject(a.stub, (_, state) => {
      const kv = state.storage.kv;
      for (const [key, r] of [...kv.list<Receipt>({ prefix: "job:" })])
        kv.put(key, { ...r, retry_at: 1 });
    });
  const receipts = () =>
    runInDurableObject(a.stub, (_, state) =>
      [...state.storage.kv.list<Receipt>({ prefix: "job:" })].map(([, r]) => r),
    );
  send.mockClear().mockRejectedValueOnce(new Error("unavailable"));
  const start = systemClock.now();
  await due();
  await runDurableObjectAlarm(a.stub);
  expect(send).toHaveBeenCalledTimes(2);
  const wakeup = await runInDurableObject(a.stub, (_, state) =>
    state.storage.getAlarm(),
  );
  expect(wakeup).toBeGreaterThan(start);
  expect(wakeup).toBeLessThanOrEqual(systemClock.now() + 60000);
  for (let round = 0; round < 4; round++) {
    await due();
    await runDurableObjectAlarm(a.stub);
  }
  expect((await receipts()).map((r) => r.attempts)).toEqual([0, 0]);
  await deliver(send.mock.calls[0]?.[0]);
  expect((await receipts()).some((r) => r.job.stage === "store")).toBe(true);
});

it("SEC17 stops after the initial execution and three real retries, logging only safe fields", async () => {
  const a = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  const body = HostedJob.parse(send.mock.calls[0]?.[0]);
  const fail = vi.fn(() =>
    Promise.reject(new TypeError("sensitive test text")),
  );
  const logs = vi.spyOn(logger, "logEvent").mockImplementation(() => {});
  for (let i = 0; i < 5; i++) {
    await handleQueueBatch(
      createMessageBatch("mail", [
        {
          body,
          id: randomPart(12),
          timestamp: systemClock.now(),
          attempts: i + 1,
        },
      ]),
      env,
      { ...STAGES, verify: fail },
    );
  }
  expect(fail).toHaveBeenCalledTimes(4);
  expect(logs).toHaveBeenCalledWith("mail_stage_failed", {
    stage: "verify",
    count: 4,
    error_name: "TypeError",
  });
  expect(JSON.stringify(logs.mock.calls)).not.toContain("sensitive test text");
  await runDurableObjectAlarm(a.stub);
  expect(await env.FILES.get(a.id + "/" + body.receipt_id + "/raw")).toBeNull();
});

it("SEC17 re-arms after a dependency fails and retries directory maintenance independently", async () => {
  const a = await inbox();
  const db = directory(env).db;
  await api(a.token);
  await db
    .prepare("INSERT INTO access_routes VALUES ('link','expired',?,1)")
    .bind(a.id)
    .run();
  await db.exec(
    "CREATE TRIGGER cleanup_down BEFORE DELETE ON access_routes BEGIN SELECT RAISE(ABORT, 'offline'); END;",
  );
  await runDurableObjectAlarm(a.stub);
  const next = () =>
    runInDurableObject(a.stub, (_, state) => state.storage.getAlarm());
  expect(await next()).toBeLessThanOrEqual(systemClock.now() + 60000);
  await db.exec("DROP TRIGGER cleanup_down");
  await runDurableObjectAlarm(a.stub);
  expect(
    await db
      .prepare("SELECT 1 FROM access_routes WHERE lookup='expired'")
      .first(),
  ).toBeNull();
  const wrapped = await runInDurableObject(a.stub, (_, state) => {
    const key = state.storage.kv.get("data-key:v1");
    state.storage.kv.delete("data-key:v1");
    return key;
  });
  await runDurableObjectAlarm(a.stub);
  expect(await next()).toBeGreaterThan(systemClock.now());
  expect(await next()).toBeLessThanOrEqual(systemClock.now() + 60000);
  await runInDurableObject(a.stub, (_, state) =>
    state.storage.kv.put("data-key:v1", wrapped),
  );
  await runDurableObjectAlarm(a.stub);
  expect(await next()).not.toBeNull();
});

it("SEC17 rejects a late store attempt after the alarm has reassigned its lease", async () => {
  const a = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  await deliver(send.mock.calls[0]?.[0]);
  const msg = HostedJob.parse(send.mock.calls[1]?.[0]);
  await expect(
    hostedStage(env, msg, async (scoped, job, lease) => {
      await runInDurableObject(a.stub, (_, state) => {
        const key = "job:" + job.mail_id,
          kv = state.storage.kv;
        kv.put(key, { ...kv.get<Receipt>(key), retry_at: 1 });
      });
      await runDurableObjectAlarm(a.stub);
      return STAGES.store(scoped, job, lease);
    }),
  ).rejects.toThrow("Expired receipt");
  expect(await personal(a.id, (db) => findMail(db, msg.receipt_id))).toBeNull();
  await deliver(msg);
  expect(
    await personal(a.id, (db) => findMail(db, msg.receipt_id)),
  ).not.toBeNull();
});

it("SEC16 retires only the selected connection and login, including locally expired sessions", async () => {
  const a = await inbox(),
    b = await inbox();
  const kinds = async (id: string) =>
    (
      await directory(env)
        .db.prepare(
          "SELECT kind FROM access_routes WHERE user_id=? ORDER BY kind",
        )
        .bind(id)
        .all()
    ).results.map((r) => r.kind);
  expect(
    await (await api(a.token, "revoke_agent", { agent_id: a.agent.id })).json(),
  ).toMatchObject({ status: "ok" });
  expect(await kinds(a.id)).toEqual(["session"]);
  expect((await mcpRequest("tools/list", {}, a.key)).status).toBe(401);
  expect(
    await (
      await api(a.token, "revoke_session", { session_id: a.session })
    ).json(),
  ).toMatchObject({ status: "ok" });
  expect(await kinds(a.id)).toEqual([]);
  expect((await api(a.token)).status).toBe(401);
  expect(await kinds(b.id)).toEqual(["key", "oauth", "session"]);
  expect((await api(b.token)).status).toBe(200);
  expect((await mcpRequest("tools/list", {}, b.key)).status).toBe(200);
  await personal(b.id, (db) => db.run("UPDATE sessions SET expires_at=1"));
  await runDurableObjectAlarm(b.stub);
  expect(await kinds(b.id)).toEqual(["key", "oauth"]);
  expect((await api(b.token)).status).toBe(401);
});

it("SEC16 permits logout and disconnection while expired mail cannot be removed", async () => {
  const a = await inbox(),
    b = await inbox();
  const mail = mailRow({
    address_id: a.address.id,
    delete_at: 1,
    raw_key: a.id + "/due/raw",
  });
  await personal(a.id, (db) => {
    insertMail(db, mail);
    db.run(
      "CREATE TRIGGER retention_offline BEFORE DELETE ON mails BEGIN SELECT RAISE(ABORT, 'retention offline'); END",
    );
  });

  await expect(
    api(a.token, "read_any_mail", { mail_id: mail.id }),
  ).rejects.toThrow("retention offline");
  expect(
    await (await api(a.token, "get_agent", { agent_id: a.agent.id })).json(),
  ).toMatchObject({ status: "ok" });
  expect(
    await (await api(a.token, "revoke_agent", { agent_id: b.agent.id })).json(),
  ).toMatchObject({ status: "not_found" });
  expect(
    await (await api(a.token, "revoke_agent", { agent_id: a.agent.id })).json(),
  ).toMatchObject({ status: "ok" });
  expect(await (await api(a.token)).json()).toMatchObject({
    data: { sessions: [{ session_id: a.session, current: true }] },
  });
  expect(
    await (
      await api(a.token, "revoke_session", { session_id: a.session })
    ).json(),
  ).toMatchObject({ status: "ok" });
  expect((await api(a.token)).status).toBe(401);
  expect((await mcpRequest("tools/list", {}, a.key)).status).toBe(401);

  await personal(a.id, (db) => db.run("DROP TRIGGER retention_offline"));
  expect(await runDurableObjectAlarm(a.stub)).toBe(true);
  expect(await personal(a.id, (db) => findMail(db, mail.id))).toBeNull();
  expect((await api(a.token)).status).toBe(401);
  expect((await mcpRequest("tools/list", {}, a.key)).status).toBe(401);
  expect((await mcpRequest("tools/list", {}, b.key)).status).toBe(200);
});

it("SEC26 refuses a revoked login during directory failure and retries just its removal", async () => {
  const a = await inbox();
  const db = directory(env).db;
  const session = () =>
    db
      .prepare("SELECT 1 FROM access_routes WHERE user_id=? AND kind='session'")
      .bind(a.id)
      .first();
  await db.exec(
    "CREATE TRIGGER revoke_down BEFORE DELETE ON access_routes BEGIN SELECT RAISE(ABORT, 'offline'); END;",
  );
  expect(
    await (
      await api(a.token, "revoke_session", { session_id: a.session })
    ).json(),
  ).toMatchObject({ status: "ok" });
  expect(await session()).not.toBeNull();
  expect((await api(a.token)).status).toBe(401);
  expect(
    await runInDurableObject(a.stub, (_, state) => state.storage.getAlarm()),
  ).toBeLessThanOrEqual(systemClock.now() + 60000);
  await db.exec("DROP TRIGGER revoke_down");
  await runDurableObjectAlarm(a.stub);
  expect(await session()).toBeNull();
  expect((await mcpRequest("tools/list", {}, a.key)).status).toBe(200);
});

it("SEC17 maintains retention during suspension, resumes delivery and stops on closure", async () => {
  const a = await inbox();
  const send = vi.spyOn(env.MAIL_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
  await accept(a.address.address);
  const msg = HostedJob.parse(send.mock.calls[0]?.[0]);
  const key = "job:" + msg.receipt_id;
  const setStatus = (status: string) =>
    directory(env)
      .db.prepare("UPDATE accounts SET status=? WHERE user_id=?")
      .bind(status, a.id)
      .run();
  const due = () =>
    runInDurableObject(a.stub, (_, state) => {
      const kv = state.storage.kv;
      kv.put(key, { ...kv.get<Receipt>(key), retry_at: 1 });
    });
  const next = () =>
    runInDurableObject(a.stub, (_, state) => state.storage.getAlarm());
  const mail = mailRow({
    address_id: a.address.id,
    delete_at: 1,
    raw_key: a.id + "/old/raw",
  });
  await personal(a.id, (db) => insertMail(db, mail));
  await env.FILES.put(mail.raw_key, "expired");
  await setStatus("suspended");
  await due();
  await runDurableObjectAlarm(a.stub);
  expect(await env.FILES.get(mail.raw_key)).toBeNull();
  expect(await next()).toBeGreaterThan(systemClock.now());
  expect(
    await runInDurableObject(a.stub, (_, state) => state.storage.kv.get(key)),
  ).toMatchObject({ attempts: 0 });
  expect(send).toHaveBeenCalledTimes(1);
  expect((await api(a.token)).status).toBe(401);
  await setStatus("active");
  await due();
  expect(await runDurableObjectAlarm(a.stub)).toBe(true);
  expect(send.mock.calls[1]?.[0]).toEqual(msg);
  await setStatus("closed");
  await due();
  expect(await runDurableObjectAlarm(a.stub)).toBe(true);
  expect(await next()).toBeNull();
  expect(send).toHaveBeenCalledTimes(2);
});
