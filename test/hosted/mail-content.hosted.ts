import { runInDurableObject } from "cloudflare:test";
import { storeName } from "../../src/store/data-store";
import { Db } from "../../src/store/db";
import { listScreenMails } from "../../src/store/mails";
import { MailId } from "../../src/shared/ids";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { mailKeys } from "../../src/store/mail-keys";
import { MailView, sealMail } from "../../src/store/mail-content";
import { insertMail, deleteMails } from "../../src/store/mails";
import { insertAddress } from "../../src/store/addresses";
import { addressRow, mailRow } from "../helpers/rows";
import { setup, account, personal } from "./fixtures";
beforeAll(async () => {
  await setup();
});
it("SEC20 opens only requested fields and deletes ciphertext with its mail", async () => {
  const a = await account("owner");
  await personal(a.id, async (db, kv) => {
    const keys = await mailKeys(kv, env, a.id);
    const addr = addressRow(),
      mail = mailRow({
        address_id: addr.id,
        subject: "",
        from_address: "",
        agent_text: "",
      });
    insertAddress(db, addr);
    const save = await sealMail(
      keys,
      mail.id,
      addr.id,
      { subject: "private", from_address: "sender@example.net" },
      {
        agent_text: "body",
        message_id: null,
        in_reply_to: null,
        references: null,
      },
      [],
    );
    db.transaction(() => {
      insertMail(db, mail);
      save(db);
    });
    const view = new MailView(keys);
    await view.one(db, mail.id);
    expect(view.heads.get(mail.id)?.subject).toBe("private");
    expect(view.details.size).toBe(0);
    await view.one(db, mail.id, true);
    expect(view.details.get(mail.id)?.agent_text).toBe("body");
    db.transaction(() => deleteMails(db, [mail.id]));
    const fresh = new MailView(keys);
    await fresh.one(db, mail.id, true);
    expect(fresh.heads.size).toBe(0);
    expect(db.run("DELETE FROM mail_boxes")).toBe(0);
  });
});

it("SEC20 matches across batches, tied timestamps and literal wildcards without opening bodies", async () => {
  const a = await account("search");
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  await runInDurableObject(stub, async (_, state) => {
    const view = new MailView(await mailKeys(state.storage.kv, env, a.id));
    const db = new Db(state.storage, view);
    const address = addressRow();
    insertAddress(db, address);
    const ids: MailId[] = [];
    for (let i = 0; i < 132; i++) {
      const mail = mailRow({
        id: MailId.parse("m_" + String(i).padStart(16, "0")),
        address_id: address.id,
        subject: "",
        from_address: "",
        agent_text: "",
        received_at: 1,
      });
      const save = await sealMail(
        view.keys,
        mail.id,
        address.id,
        {
          subject: i < 3 ? "請求_A%" : "請求Xa0",
          from_address: "sender@example.net",
        },
        {
          agent_text: "Body",
          message_id: null,
          in_reply_to: null,
          references: null,
        },
        [],
      );
      db.transaction(() => {
        insertMail(db, mail);
        save(db);
      });
      ids.push(mail.id);
    }
    const select = (before: { at: number; id: string } | null) =>
      listScreenMails(db, {
        tab: "inbox",
        query: "請求_a%",
        limit: 2,
        before,
        agent_id: null,
        address_id: null,
        kind: null,
      });
    await view.page(db, null, 2, () => select(null));
    expect(select(null).map((r) => r.id)).toEqual([ids[2], ids[1]]);
    const before = { at: 1, id: ids[1]! };
    await view.page(db, before, 2, () => select(before));
    expect(select(before).map((r) => r.id)).toEqual([ids[0]]);
    expect(view.details.size).toBe(0);
    // Fail closed if the selector ever returns a row outside the opened batch.
    await expect(
      view.page(db, null, 1, () => [{ id: ids[0]! }]),
    ).rejects.toThrow("Missing mail header");
    await view.page(db, { at: 1, id: ids[0]! }, 2, () => {
      throw new Error("No remaining rows");
    });
    expect(view.heads.size).toBe(0);
    await view.page(db, before, 2, () => select(before));
    db.run("UPDATE mails SET status='discarded'");
    expect(select(before)).toEqual([]);
  });
});
