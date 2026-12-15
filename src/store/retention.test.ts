import { expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { addressRow, mailRow, userRow } from "../../test/helpers/rows";
import { insertAddress } from "./addresses";
import { insertUser } from "./users";
import { findMail, insertMail } from "./mails";
import { applyRetention, upcomingExpiry } from "./retention";
it("keeps the earlier deadline during grace and never revives expired mail", async () => {
  await withDb((db) => {
    const day = 86400000,
      now = 400 * day;
    const addr = addressRow();
    insertAddress(db, addr);
    insertUser(db, userRow());
    const add = (age: number, remaining: number) => {
      const mail = mailRow({
        address_id: addr.id,
        received_at: now - age * day,
        delete_at: now + remaining * day,
      });
      insertMail(db, mail);
      return () => findMail(db, mail.id)?.delete_at;
    };
    const old = add(150, 215),
      near = add(361, 4),
      recent = add(23, 342),
      past = add(370, -5);
    applyRetention(db, 30, now, false);
    expect(old()).toBe(now + 30 * day);
    expect(near()).toBe(now + 4 * day);
    expect(recent()).toBe(now + 7 * day);
    expect(upcomingExpiry(db, now)).toEqual({ count: 2, first: now + 4 * day });
    applyRetention(db, 365, now, true);
    expect(old()).toBe(now + 215 * day);
    expect(past()).toBe(now - 5 * day);
  });
});
