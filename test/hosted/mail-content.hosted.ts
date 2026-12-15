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
