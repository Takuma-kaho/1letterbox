// Seed existing rows directly in the original named store, bypassing the new routing.
import { env, exports } from "cloudflare:workers";
import { z } from "zod";
import { it, expect } from "vitest";
import { AttachmentId, MailId, newId } from "../../src/shared/ids";
import { makeFileLinkPath } from "../../src/shared/file-link";
import { systemClock } from "../../src/shared/clock";
import { insertUser } from "../../src/store/users";
import { insertAddress } from "../../src/store/addresses";
import { insertAttachment, insertMail } from "../../src/store/mails";
import { userRow, addressRow, mailRow } from "../helpers/rows";
import { withAppDb, ORIGIN, addSession } from "../helpers/app";

it("reads legacy settings, mail, attachments and existing signed links with no hosted setup", async () => {
  const owner = userRow({ locale: "ja", retention_days: 365 }),
    address = addressRow();
  const id = newId(MailId),
    file = newId(AttachmentId);
  const prefix = owner.id + "/" + id + "/";
  const key = prefix + file;
  const mail = mailRow({ id, address_id: address.id, raw_key: prefix + "raw" });
  const oldLink = await makeFileLinkPath(env.ENCRYPTION_KEY, {
    content_key: key,
    name: "old.txt",
    type: "text/plain",
    expires_at: systemClock.now() + 60000,
  });
  await withAppDb((db) => {
    expect(
      db.first(
        z.object({ name: z.string() }),
        "SELECT name FROM sqlite_master WHERE name IN ('forwarding_versions','rotate_forwarding_version')",
      ),
    ).toBeNull();
    insertUser(db, owner);
    insertAddress(db, address);
    insertMail(db, mail);
    insertAttachment(db, {
      id: file,
      mail_id: id,
      content_key: key,
      name: "old.txt",
      type: "text/plain",
      size: 3,
      checked: true,
      blocked: null,
    });
  });
  await env.FILES.put(
    mail.raw_key,
    "From: legacy@example.net\r\nSubject: Previous mail\r\n\r\nBody before update",
  );
  await env.FILES.put(key, "old");
  const headers = {
    Cookie: "__Host-session=" + (await addSession()),
    Origin: ORIGIN,
  };
  const request = (name: string, input: unknown) =>
    exports.default.fetch(ORIGIN + "/api/ops/" + name, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    });
  expect(await (await request("get_home_summary", {})).json()).toMatchObject({
    data: { locale: "ja", retention_days: 365 },
  });
  expect(
    await (await request("read_any_mail", { mail_id: id })).text(),
  ).toContain("Body before update");
  for (const response of [
    await exports.default.fetch(ORIGIN + oldLink),
    await exports.default.fetch(ORIGIN + "/api/attachments/" + file, {
      headers,
    }),
  ]) {
    expect(response.status).toBe(200);
    expect(new TextDecoder().decode(await response.arrayBuffer())).toBe("old");
  }
});
