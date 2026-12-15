import { rotateMailKey } from "../../src/store/mail-keys";
import { putMailFile, sealFixture } from "./fixtures";
// Hosted file, key and download isolation.
import { env, exports } from "cloudflare:workers";
import { runInDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  newId,
  ApprovalId,
  ViewRuleId,
  AttachmentId,
  type UserId,
} from "../../src/shared/ids";
import { insertViewRule } from "../../src/store/view-rules";
import { insertAddress } from "../../src/store/addresses";
import { insertMail, insertAttachment } from "../../src/store/mails";
import { upsertAttachmentRule } from "../../src/store/attachment-rules";
import { personalKey, provisionKey } from "../../src/store/personal-key";
import { personalFiles } from "../../src/store/personal-files";
import { directory } from "../../src/store/directory";
import { storeName } from "../../src/store/data-store";
import { mailRow, addressRow } from "../helpers/rows";
import { callTool, toolContentOf } from "../helpers/app";
import { account, setup, personal, api } from "./fixtures";

beforeAll(async () => {
  await setup();
});
it("SEC15 denies foreign reads, writes, lists and mixed batch deletes", async () => {
  const a = await account("a"),
    b = await account("b");
  const store = personalFiles(env.FILES, a.id);
  const own = a.id + "/ok",
    foreign = b.id + "/other";
  await store.put(own, new ArrayBuffer(3));
  await expect(store.get(foreign)).rejects.toThrow();
  await expect(store.put(foreign, new ArrayBuffer(3))).rejects.toThrow();
  await expect(store.list({ prefix: b.id })).rejects.toThrow();
  await expect(store.delete([own, foreign])).rejects.toThrow();
  expect((await store.list()).objects.map((o) => o.key)).toEqual([own]);
  expect((await store.get(own))?.size).toBe(3);
  await store.delete(own);
  expect(await store.get(own)).toBeNull();
});
it("SEC20 binds a wrapped key to its original account and never replaces it", async () => {
  const a = await account("first"),
    b = await account("other");
  function store(id: UserId) {
    return env.DATA_STORE.getByName(
      storeName({ edition: "hosted", user_id: id }),
    );
  }
  await runInDurableObject(store(a.id), async (_, state) => {
    const key = await personalKey(state.storage.kv, env, a.id);
    await expect(provisionKey(state.storage.kv, env, a.id)).rejects.toThrow();
    await expect(personalKey(state.storage.kv, env, b.id)).rejects.toThrow();
    expect(await personalKey(state.storage.kv, env, a.id)).toBe(key);
  });
});
async function attachmentFixture(mode: "ask" | "provide") {
  const a = await account("first");
  const address = addressRow(),
    mail = mailRow({ address_id: address.id });
  const id = newId(AttachmentId),
    key = a.id + "/" + mail.id + "/" + id;
  await putMailFile(a.id, key, "test");
  const rule = { agent_id: a.agent.id, sender: mail.from_address };
  await personal(a.id, (db) => {
    insertAddress(db, address);
    insertMail(db, mail);
    insertViewRule(db, {
      id: newId(ViewRuleId),
      agent_id: a.agent.id,
      address_id: address.id,
      sender: null,
      service_id: null,
      mail_kind: null,
      origin: "manual",
      origin_id: null,
      created_at: 1,
    });
    upsertAttachmentRule(db, { ...rule, mode }, 1);
    insertAttachment(db, {
      id,
      mail_id: mail.id,
      name: "example.pdf",
      type: "application/pdf",
      size: 4,
      checked: true,
      blocked: null,
      content_key: key,
    });
  });
  await sealFixture(a.id, mail.id);
  const download = () =>
    callTool(a.key, "get_attachment", {
      attachment_id: id,
      request_key: "download-test",
    });
  return { a, download, rule, mail, id, key };
}
it("SEC16 reopens the file name for approval and keeps it out of completed waits", async () => {
  const { a, download } = await attachmentFixture("ask");
  const requested = download();
  const lookup = () =>
    personal(a.id, (db) =>
      db.first(
        z.object({ id: ApprovalId }),
        "SELECT id FROM approval_requests WHERE kind='attachment' AND status='pending'",
      ),
    );
  await vi.waitFor(async () => expect(await lookup()).not.toBeNull());
  const approval_id = (await lookup())!.id;
  const approvals = await (await api(a.token, "list_approvals")).text();
  expect(
    await (await api(a.token, "approve", { approval_id })).json(),
  ).toMatchObject({ status: "ok" });
  const result = toolContentOf(await requested);
  expect(JSON.stringify(result)).toContain("example.pdf");
  expect(approvals).toContain("example.pdf");
  const waits = await personal(a.id, (db) =>
    db.all(
      z.object({ result: z.string() }),
      "SELECT result FROM waits WHERE tool='get_attachment'",
    ),
  );
  expect(waits).toHaveLength(1);
  expect(JSON.stringify(waits)).not.toContain("example.pdf");
});
it("SEC16 checks access again on a signed grant after policy changes and revocation", async () => {
  const { a, download, rule, mail, id, key } =
    await attachmentFixture("provide");
  const db = directory(env).db;
  await db.exec(
    "CREATE TRIGGER deny_link BEFORE INSERT ON access_routes WHEN NEW.kind='link' BEGIN SELECT RAISE(ABORT, 'offline'); END;",
  );
  expect(await download()).toHaveProperty("error");
  expect(
    await personal(a.id, (_, kv) => [...kv.list({ prefix: "grant:" })].length),
  ).toBe(0);
  await db.exec("DROP TRIGGER deny_link");
  const reply = toolContentOf(await download());
  expect(JSON.stringify(reply)).toContain("example.pdf");
  const record = await personal(a.id, (db) =>
    db.first(
      z.object({ result: z.string() }),
      "SELECT result FROM request_keys WHERE operation='get_attachment'",
    ),
  );
  expect(record?.result).toContain(id);
  expect(record?.result).not.toContain("example.pdf");
  expect(record?.result).not.toContain("application/pdf");
  const { url } = z.object({ url: z.string() }).parse(reply.structured);
  expect(new URL(url).pathname).toMatch(
    /^\/files\/[a-z0-9]{40}\.[a-f0-9]{64}$/,
  );
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect((await exports.default.fetch(url + "x")).status).toBe(404);
  expect(
    new TextDecoder().decode(
      await (await exports.default.fetch(url)).arrayBuffer(),
    ),
  ).toBe("test");
  await personal(a.id, (db) =>
    db.run(
      "UPDATE attachments SET content_key=?",
      a.id + "/" + mail.id + "/raw",
    ),
  );
  expect((await exports.default.fetch(url)).status).toBe(404);
  await personal(a.id, (db) =>
    db.run("UPDATE attachments SET content_key=?", key),
  );
  await env.FILES.delete(key);
  expect((await exports.default.fetch(url)).status).toBe(404);
  await putMailFile(a.id, key, "test");
  await personal(a.id, (db) => db.run("UPDATE mails SET delete_at=1"));
  expect((await exports.default.fetch(url)).status).toBe(404);
  await personal(a.id, (db) => db.run("UPDATE mails SET delete_at=NULL"));
  await personal(a.id, (db) =>
    upsertAttachmentRule(db, { ...rule, mode: "withhold" }, 2),
  );
  expect((await exports.default.fetch(url)).status).toBe(404);
  await personal(a.id, (db) => {
    upsertAttachmentRule(db, { ...rule, mode: "provide" }, 3);
  });
  await db.exec(
    "CREATE TRIGGER deny_remove BEFORE DELETE ON access_routes BEGIN SELECT RAISE(ABORT, 'offline'); END;",
  );
  expect(
    await (await api(a.token, "revoke_agent", { agent_id: a.agent.id })).json(),
  ).toMatchObject({ status: "ok" });
  expect((await exports.default.fetch(url)).status).toBe(404);
  const link = () =>
    db
      .prepare("SELECT 1 FROM access_routes WHERE kind='link' AND user_id=?")
      .bind(a.id)
      .first();
  expect(await link()).not.toBeNull();
  await db.exec("DROP TRIGGER deny_remove");
  await runDurableObjectAlarm(stub);
  expect(await link()).toBeNull();
  expect((await exports.default.fetch(url)).status).toBe(404);
});

it("SEC20 refuses missing keys instead of recreating them", async () => {
  const a = await account("lost-key");
  await runInDurableObject(
    env.DATA_STORE.getByName(storeName({ edition: "hosted", user_id: a.id })),
    async (_, state) => {
      state.storage.kv.delete("data-key:v1");
      await expect(personalKey(state.storage.kv, env, a.id)).rejects.toThrow(
        "Missing personal key",
      );
      expect(state.storage.kv.get("data-key:v1")).toBeUndefined();
    },
  );
});

it("SEC20 authenticates hosted files before range reads, including across rotation", async () => {
  const a = await account("raw");
  const path = a.id + "/m_example/raw";
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  const files = personalFiles(env.FILES, a.id, (key, v) =>
    stub.mailFileKey(key, v),
  );
  const bytes = new Uint8Array([0, 255, 1, 254, 0, 128]);
  await files.put(path, bytes.buffer);
  const object = await env.FILES.get(path);
  const sealed = await object!.arrayBuffer();
  expect(sealed.byteLength).toBe(bytes.byteLength + 29);
  await runInDurableObject(stub, async (_, state) => {
    await rotateMailKey(state.storage, env, a.id);
  });
  expect(new Uint8Array(await (await files.get(path))!.arrayBuffer())).toEqual(
    bytes,
  );
  expect(
    await (
      await files.get(path, { range: { offset: 1, length: 2 } })
    )?.arrayBuffer(),
  ).toEqual(bytes.slice(1, 3).buffer);
  expect(
    await (await files.get(path, { range: { suffix: 2 } }))?.arrayBuffer(),
  ).toEqual(bytes.slice(-2).buffer);
  const other = path + "-other";
  await env.FILES.put(other, sealed, { customMetadata: { mailVersion: "1" } });
  await expect(files.get(other)).rejects.toThrow();
  await env.FILES.put(other, "unsealed");
  await expect(files.get(other)).rejects.toThrow();
  await expect(
    personalFiles(env.FILES, a.id).put(path, bytes.buffer),
  ).rejects.toThrow();
});
