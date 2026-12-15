import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { it, expect } from "vitest";
import { account, setup } from "./fixtures";
import { addressRow } from "../helpers/rows";
import { storeName } from "../../src/store/data-store";
import { Db } from "../../src/store/db";
import { mailKeys, rotateMailKey } from "../../src/store/mail-keys";
import { MailView } from "../../src/store/mail-content";
import { personalFiles } from "../../src/store/personal-files";
import { insertAddress } from "../../src/store/addresses";
import {
  newId,
  OutgoingMailId,
  OutgoingAttachmentId,
} from "../../src/shared/ids";
import {
  insertOutgoingMail,
  prepareSentPage,
  listScreenOutgoingMails,
  insertOutgoingAttachment,
  findOutgoingMail,
  listOutgoingAttachments,
} from "../../src/store/outgoing-mails";
it("keeps sent content, filenames and bytes private across rotation and export", async () => {
  await setup();
  const a = await account("account");
  await runInDurableObject(
    env.DATA_STORE.getByName(storeName({ edition: "hosted", user_id: a.id })),
    async (_, state) => {
      const keys = await mailKeys(state.storage.kv, env, a.id);
      const view = new MailView(keys),
        db = new Db(state.storage, view);
      const addr = addressRow();
      insertAddress(db, addr);
      const target = {
        id: newId(OutgoingMailId),
        agent_id: a.agent.id,
        from_address_id: addr.id,
      };
      const head = {
        to: ["test@example.org"],
        cc: ["other@example.org"],
        subject: "private subject",
      };
      const file = {
        id: newId(OutgoingAttachmentId),
        name: "private.txt",
        type: "text/plain",
      };
      const detail = { body: "private content", files: [file] };
      const save = await view.outgoing.prepare(target, head, detail);
      const path = a.id + "/out/" + target.id + "/" + file.id;
      db.transaction(() => {
        insertOutgoingMail(db, {
          ...target,
          ...head,
          body: detail.body,
          recipient_count: 2,
          message_id: "id",
          reply_to_mail_id: null,
          status: "waiting",
          created_at: 1,
          sent_at: null,
          delete_at: null,
        });
        insertOutgoingAttachment(db, {
          ...file,
          outgoing_mail_id: target.id,
          size: 3,
          content_key: path,
        });
        save(db);
      });
      const raw = state.storage.sql.exec("SELECT * FROM outgoing_mails").one();
      expect(raw).toMatchObject({ to: "[]", cc: "[]", subject: "", body: "" });
      expect(
        state.storage.sql
          .exec("SELECT name,type FROM outgoing_attachments")
          .one(),
      ).toEqual({ name: "", type: "" });
      const store = personalFiles(env.FILES, a.id, (k, v) => keys.file(k, v));
      const bytes = Uint8Array.of(1, 2, 3).buffer;
      await store.put(path, bytes);
      expect((await env.FILES.get(path))?.size).toBeGreaterThan(
        bytes.byteLength,
      );
      await rotateMailKey(state.storage, env, a.id);
      const rotated = await mailKeys(state.storage.kv, env, a.id);
      expect(
        await (
          await personalFiles(env.FILES, a.id, (k, v) =>
            rotated.file(k, v),
          ).get(path)
        )?.arrayBuffer(),
      ).toEqual(bytes);
      const opened = new MailView(rotated),
        later = new Db(state.storage, opened);
      const filter = {
        agent_id: null,
        address_id: null,
        before: null,
        limit: 101,
        query: "OTHER@",
      };
      await prepareSentPage(later, filter);
      expect(listScreenOutgoingMails(later, filter)).toMatchObject([head]);
      expect(opened.outgoing.details.size).toBe(0);
      const miss = { ...filter, query: "unrelated" };
      await prepareSentPage(later, miss);
      expect(listScreenOutgoingMails(later, miss)).toEqual([]);
      await opened.outgoing.open(later, target.id);
      expect(findOutgoingMail(later, target.id)).toMatchObject({
        ...head,
        body: detail.body,
      });
      expect(listOutgoingAttachments(later, target.id)[0]).toMatchObject(file);
      expect(
        await opened.exportRow(later, "outgoing_mails", raw),
      ).toMatchObject({ body: detail.body, to: JSON.stringify(head.to) });
      db.run("UPDATE outgoing_boxes SET header=detail");
      await expect(opened.outgoing.open(later, target.id)).rejects.toThrow();
      db.run("DELETE FROM outgoing_attachments");
      db.run("DELETE FROM outgoing_mails");
      expect(
        state.storage.sql.exec("SELECT * FROM outgoing_boxes").toArray(),
      ).toEqual([]);
    },
  );
});
