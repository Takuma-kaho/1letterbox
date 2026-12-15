import { it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:workers";
import { account, personal, setup } from "./fixtures";
import { addressRow, mailRow } from "../helpers/rows";
import { insertMail } from "../../src/store/mails";
import { insertAddress } from "../../src/store/addresses";
import { encryptSecret, importSecretKey } from "../../src/shared/crypto";
import { personalKey } from "../../src/store/personal-key";
import { applyRetention } from "../../src/store/retention";
import {
  notifyExpiry,
  startExpiryNotices,
  cancelExpiryNotices,
} from "../../src/ops/settings/expiry-notice";
beforeAll(async () => {
  await setup();
});
it("retries a failed expiry reminder and sends one content-free summary", async () => {
  const { id } = await account("first");
  await personal(id, async (db, kv) => {
    const address = addressRow();
    insertAddress(db, address);
    insertMail(db, mailRow({ address_id: address.id, delete_at: 86400000 }));
    kv.put("expiry-notice", 1);
    kv.put(
      "contact",
      await encryptSecret(
        await importSecretKey(await personalKey(kv, env, id)),
        "contact@example.org",
        "contact:" + id,
      ),
    );
    const notices: unknown[] = [];
    const run = (now: number) =>
      notifyExpiry(env, id, { db, kv }, now, (_env, ...args) => {
        notices.push(args);
        return notices.length === 1
          ? Promise.reject(Error("offline"))
          : Promise.resolve();
      });
    await run(1);
    await run(2);
    expect(notices).toHaveLength(1);
    await run(3600001);
    await run(3600002);
    expect(notices).toEqual(
      Array(2).fill(["contact@example.org", 1, 86400000]),
    );
  });
});

it("warns before early expirations and keeps the day-23 reminder without duplicates", async () => {
  const { id } = await account("downgrade");
  await personal(id, async (db, kv) => {
    const address = addressRow(),
      day = 86400000,
      now = 400 * day;
    insertAddress(db, address);
    for (const age of [360, 21, 90]) {
      insertMail(
        db,
        mailRow({
          address_id: address.id,
          received_at: now - age * day,
          delete_at: now + (365 - age) * day,
        }),
      );
    }
    kv.put(
      "contact",
      await encryptSecret(
        await importSecretKey(await personalKey(kv, env, id)),
        "notice@example.org",
        "contact:" + id,
      ),
    );
    applyRetention(db, 30, now, false);
    startExpiryNotices({ db, kv }, now);
    const sent: number[][] = [];
    const run = (d: number) =>
      notifyExpiry(
        env,
        id,
        { db, kv },
        now + d * day,
        async (_env, _email, count, first) => {
          sent.push([count, (first - now) / day]);
          await Promise.resolve();
        },
      );
    expect(kv.get("expiry-notice")).toBe(now);
    await run(0);
    await run(1);
    await run(3);
    expect(kv.get("expiry-notice")).toBe(now + 23 * day);
    await run(23);
    await run(24);
    expect(sent).toEqual([
      [1, 5],
      [1, 9],
      [1, 30],
    ]);
    expect(kv.get("expiry-notice")).toBeUndefined();
    startExpiryNotices({ db, kv }, now);
    cancelExpiryNotices(kv);
    await run(3);
    expect(sent).toHaveLength(3);
  });
});
