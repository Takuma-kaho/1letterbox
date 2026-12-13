// SEC07: codes never reach logs, the audit log, request_keys, or waits.
// SEC08: a code is given once; a rejected code is deleted.
// SEC01: get_code stays within the agent's reach.
// See docs/05_development/00_test_plan.md「6-1. 項目一覧」
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { onlyApprovalId, requestIdOf } from "../helpers/approvals";
import { codeSetup, dataOf } from "../helpers/codes";
import { withDb } from "../helpers/db";
import { findCode } from "../../src/store/codes";
import { MailRow } from "../../src/store/mails";

const SECRET = "918273";
const AnyRow = z.record(z.string(), z.unknown());

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SEC07 codes stay out of every record", () => {
  it("SEC07 keeps the value out of logs, audit_logs, request_keys, waits, and approval_requests", async () => {
    const logged: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logged.push(String(line));
    });
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      await t.addCode({ value: SECRET });
      const waiting = await t.getCode();
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      const given = await t.agentCall("get_code", {
        request_id: requestIdOf(waiting),
      });
      const tables = [
        "audit_logs",
        "request_keys",
        "waits",
        "approval_requests",
      ].map((table) =>
        JSON.stringify(db.all(AnyRow, `SELECT * FROM ${table}`)),
      );
      return { given, tables };
    });
    expect(dataOf(outcome.given)).toMatchObject({ value: SECRET });
    for (const text of [...outcome.tables, ...logged])
      expect(text).not.toContain(SECRET);
  });
});

describe("SEC08 a code is given once", () => {
  it("SEC08 does not give the code again: not to a new call, the same request_key, or the same request_id", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      await t.addCode({ value: SECRET });
      const first = await t.agentCall("get_code", {
        service: "Example",
        request_key: "key-once",
      });
      const sameKey = await t.agentCall("get_code", {
        service: "Example",
        request_key: "key-once",
      });
      const newCall = await t.getCode();
      return { first, sameKey, newCall };
    });
    expect(dataOf(outcome.first)).toMatchObject({ value: SECRET });
    expect(JSON.stringify(outcome.sameKey)).not.toContain(SECRET);
    expect(outcome.sameKey).toMatchObject({ result: { status: "ok" } });
    expect(outcome.newCall).toMatchObject({
      result: { status: "waiting_arrival" },
    });
  });

  it("SEC08 does not give it again with the same request_id after it was given", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      await t.addCode({ value: SECRET });
      const waiting = await t.getCode();
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      const id = requestIdOf(waiting);
      const given = await t.agentCall("get_code", { request_id: id });
      const again = await t.agentCall("get_code", { request_id: id });
      return { given, again };
    });
    expect(dataOf(outcome.given)).toMatchObject({ value: SECRET });
    expect(outcome.again).toMatchObject({ result: { status: "ok" } });
    expect(JSON.stringify(outcome.again)).not.toContain(SECRET);
  });

  it("SEC08 deletes a rejected code, and the agent gets rejected", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      const code = await t.addCode({ value: SECRET });
      const waiting = await t.getCode();
      await t.userCall("reject", { approval_id: onlyApprovalId(db) });
      const again = await t.agentCall("get_code", {
        request_id: requestIdOf(waiting),
      });
      return { again, left: findCode(db, code.id) };
    });
    expect(outcome.again).toMatchObject({
      result: { status: "rejected", message_id: "A04" },
    });
    expect(outcome.left).toBeNull();
  });
});

describe("SEC08 rejecting removes the whole mail's values", () => {
  it("SEC08 deletes the login link next to a rejected code, so it cannot be asked for again", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      const code = await t.addCode({ value: SECRET });
      const mail = db.first(
        MailRow,
        "SELECT * FROM mails WHERE id = ?",
        code.mail_id,
      );
      if (mail === null) throw new Error("No mail.");
      const link = await t.addCode({
        value: "https://example.com/login?t=secret",
        kind: "link",
        mail,
      });
      await t.getCode();
      await t.userCall("reject", { approval_id: onlyApprovalId(db) });
      const again = await t.getCode();
      return { link: findCode(db, link.id), again };
    });
    expect(outcome.link).toBeNull();
    expect(outcome.again).toMatchObject({
      result: { status: "waiting_arrival" },
    });
  });
});

describe("SEC01 get_code stays within the agent's reach", () => {
  it("SEC01 returns not_found for another agent's address and request_id, and leaves the code", async () => {
    const outcome = await withDb(async (db) => {
      const owner = await codeSetup(db, { confirm: "none" });
      const waiting = await owner.getCode();
      const code = await owner.addCode({ value: SECRET });
      const other = await codeSetup(db, { confirm: "none" });
      const byAddress = await other.getCode({ address_id: owner.addressId });
      const byRequestId = await other.agentCall("get_code", {
        request_id: requestIdOf(waiting),
      });
      return { byAddress, byRequestId, left: findCode(db, code.id) };
    });
    for (const result of [outcome.byAddress, outcome.byRequestId])
      expect(result).toMatchObject({
        result: { status: "not_found", message_id: "A07" },
      });
    expect(outcome.left).not.toBeNull();
  });

  it("SEC01 returns not_found for a service the agent has not registered anywhere", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      return t.getCode({ service: "Not registered" });
    });
    expect(outcome).toMatchObject({ result: { status: "not_found" } });
  });
});
