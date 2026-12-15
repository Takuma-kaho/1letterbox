import { it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { account, personal, setup } from "./fixtures";
import { addressRow, mailRow } from "../helpers/rows";
import { insertMail } from "../../src/store/mails";
import { insertAddress } from "../../src/store/addresses";
import { encryptSecret, importSecretKey } from "../../src/shared/crypto";
import { personalKey } from "../../src/store/personal-key";
import { notifyExpiry } from "../../src/ops/settings/expiry-notice";
it("retries a failed expiry reminder and sends one content-free summary", async () => {
  await setup();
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
