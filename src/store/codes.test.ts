import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { addressRow, mailRow } from "../../test/helpers/rows";
import { AddressId, CodeId, newId } from "../shared/ids";
import { insertAddress } from "./addresses";
import {
  deleteCode,
  deleteCodesOfMail,
  findCode,
  findGivableCode,
  insertCode,
  listGivableCodes,
  setCodeExpiry,
  type CodeRow,
} from "./codes";
import type { Db } from "./db";
import { insertMail } from "./mails";

function addCode(
  db: Db,
  addressId: AddressId,
  overrides: Partial<CodeRow> = {},
): CodeRow {
  const mail = mailRow({ address_id: addressId });
  insertMail(db, mail);
  const row: CodeRow = {
    id: newId(CodeId),
    mail_id: mail.id,
    address_id: addressId,
    service_id: null,
    kind: "code",
    value: new ArrayBuffer(4),
    status: "pending",
    received_at: 10_000,
    expires_at: 20_000,
    ...overrides,
  };
  insertCode(db, row);
  return row;
}

function addAddress(db: Db, address: string): AddressId {
  const row = addressRow({ address });
  insertAddress(db, row);
  return row.id;
}

describe("codes", () => {
  it("lists codes at the given addresses that arrived in time and have not expired, newest first", async () => {
    const found = await withDb((db) => {
      const a = addAddress(db, "a@agent.example.com");
      const b = addAddress(db, "b@agent.example.com");
      const other = addAddress(db, "c@agent.example.com");
      const older = addCode(db, a, { received_at: 10_000 });
      const newer = addCode(db, b, { received_at: 12_000 });
      addCode(db, a, { received_at: 9_999 }); // before since
      addCode(db, a, { received_at: 11_000, expires_at: 15_000 }); // expired at now
      addCode(db, a, { received_at: 11_000, status: "expired" });
      addCode(db, other, { received_at: 11_000 });
      return {
        ids: listGivableCodes(db, [a, b], 10_000, 15_000).map((c) => c.id),
        expected: [newer.id, older.id],
        none: listGivableCodes(db, [], 0, 0),
      };
    });
    expect(found.ids).toEqual(found.expected);
    expect(found.none).toEqual([]);
  });

  it("changes the expiry and deletes a code", async () => {
    const result = await withDb((db) => {
      const a = addAddress(db, "a@agent.example.com");
      const code = addCode(db, a);
      setCodeExpiry(db, code.id, 99_000);
      const extended = findCode(db, code.id)?.expires_at;
      return {
        extended,
        deleted: deleteCode(db, code.id),
        again: deleteCode(db, code.id),
        after: findCode(db, code.id),
      };
    });
    expect(result).toEqual({
      extended: 99_000,
      deleted: true,
      again: false,
      after: null,
    });
  });
});

describe("codes of one mail", () => {
  it("lists a code before a link of the same mail, gives the sender, and deletes them together", async () => {
    const result = await withDb((db) => {
      const a = addAddress(db, "a@agent.example.com");
      const link = addCode(db, a, { kind: "link" });
      const code = addCode(db, a, { kind: "code", mail_id: link.mail_id });
      const listed = listGivableCodes(db, [a], 0, 15_000);
      const found = findGivableCode(db, code.id);
      const marked = addCode(db, a, { status: "expired" });
      const expired = findGivableCode(db, marked.id);
      deleteCodesOfMail(db, link.mail_id);
      return {
        kinds: listed.map((c) => c.kind),
        found,
        expired,
        left: listGivableCodes(db, [a], 0, 15_000),
      };
    });
    expect(result.kinds).toEqual(["code", "link"]);
    expect(result.found).toMatchObject({
      kind: "code",
      from_address: "news@example.net",
      sender_verified: true,
    });
    expect(result.expired).toBeNull();
    expect(result.left.map((c) => c.status)).toEqual([]);
  });
});
