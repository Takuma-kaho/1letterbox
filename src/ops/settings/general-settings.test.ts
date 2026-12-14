// The general settings: language, keep period, and logins.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  approvalHarness,
  onlyApprovalId,
  ownAddress,
} from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { mailRow, userRow } from "../../../test/helpers/rows";
import { SessionId, newId, randomPart } from "../../shared/ids";
import type { Db } from "../../store/db";
import { insertMail } from "../../store/mails";
import { insertSession } from "../../store/sessions";
import { getUser, insertUser } from "../../store/users";
import { getHomeSummary } from "./home-summary";
import {
  changeLocale,
  changeRetention,
  listSessions,
  revokeSession,
} from "./general-settings";

const DAY = 24 * 60 * 60 * 1000;
const OPS = [
  changeLocale,
  changeRetention,
  listSessions,
  revokeSession,
  getHomeSummary,
];

async function setup(db: Db, files: R2Bucket = env.FILES) {
  insertUser(db, userRow({ locale: "en", retention_days: 90 }));
  return approvalHarness(db, OPS, undefined, undefined, { files });
}

function deleteAts(db: Db) {
  return db.all(
    z.object({ id: z.string(), delete_at: z.number().nullable() }),
    "SELECT id, delete_at FROM mails ORDER BY received_at",
  );
}

describe("change_locale", () => {
  it("keeps the language, and the summary gives it to the screen", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const result = await t.userCall("change_locale", { locale: "ja" });
      return {
        result,
        user: getUser(db)?.locale,
        summary: await t.userCall("get_home_summary", {}),
      };
    });
    expect(outcome.result).toMatchObject({ result: { status: "ok" } });
    expect(outcome.user).toBe("ja");
    expect(outcome.summary).toMatchObject({
      result: { data: { locale: "ja", retention_days: 90 } },
    });
  });

  it("refuses a language this version does not have", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      return t.userCall("change_locale", { locale: "xx" });
    });
    expect(outcome).toMatchObject({ result: { status: "invalid_input" } });
  });
});

describe("change_retention", () => {
  it("moves each mail's deletion time, and deletes mail past a shorter period at once, with its file", async () => {
    const prefix = `usr_${randomPart(16)}`;
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const addressId = ownAddress(db, t.agent.id);
      const now = t.clock.now();
      const old = mailRow({
        address_id: addressId,
        received_at: now - 10 * DAY,
        delete_at: now + 80 * DAY,
        raw_key: `${prefix}/old/raw`,
      });
      const fresh = mailRow({
        address_id: addressId,
        received_at: now - DAY,
        delete_at: now + 89 * DAY,
        raw_key: `${prefix}/fresh/raw`,
      });
      insertMail(db, old);
      insertMail(db, fresh);
      await env.FILES.put(old.raw_key, "x");
      await env.FILES.put(fresh.raw_key, "x");
      const result = await t.userCall("change_retention", {
        days: 7,
        request_key: "ui_key-retention-7",
      });
      const listed = await env.FILES.list({ prefix: `${prefix}/` });
      return {
        result,
        retention: getUser(db)?.retention_days,
        mails: deleteAts(db),
        files: listed.objects.map((o) => o.key),
        fresh,
        now,
      };
    });
    expect(outcome.result).toMatchObject({ result: { status: "ok" } });
    expect(outcome.retention).toBe(7);
    expect(outcome.mails).toEqual([
      { id: outcome.fresh.id, delete_at: outcome.now - DAY + 7 * DAY },
    ]);
    expect(outcome.files).toEqual([outcome.fresh.raw_key]);
  });

  it("keeps mail forever when asked", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const addressId = ownAddress(db, t.agent.id);
      insertMail(db, mailRow({ address_id: addressId, delete_at: 5_000 }));
      await t.userCall("change_retention", {
        days: "forever",
        request_key: "ui_key-retention-forever",
      });
      return { retention: getUser(db)?.retention_days, mails: deleteAts(db) };
    });
    expect(outcome.retention).toBeNull();
    expect(outcome.mails.map((m) => m.delete_at)).toEqual([null]);
  });

  it("deletes nothing while an agent's request to keep mail longer waits", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const addressId = ownAddress(db, t.agent.id);
      // Due, but not yet deleted by the daily job.
      insertMail(db, mailRow({ address_id: addressId, delete_at: 5_000 }));
      await t.agentCall("change_retention", {
        days: "forever",
        request_key: "key-retention-forever",
      });
      const whileWaiting = deleteAts(db).length;
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      return { whileWaiting, after: deleteAts(db) };
    });
    expect(outcome.whileWaiting).toBe(1);
    expect(outcome.after.map((m) => m.delete_at)).toEqual([null]);
  });

  it("keeps the change when deleting files fails, and leaves the mail to the daily job", async () => {
    const outcome = await withDb(async (db) => {
      const failing = new Proxy(env.FILES, {
        get(target, name): unknown {
          if (name === "delete")
            return () => Promise.reject(new Error("The file store is down."));
          const value: unknown = Reflect.get(target, name, target);
          return value;
        },
      });
      const t = await setup(db, failing);
      const addressId = ownAddress(db, t.agent.id);
      insertMail(
        db,
        mailRow({
          address_id: addressId,
          received_at: t.clock.now() - 10 * DAY,
        }),
      );
      const result = await t.userCall("change_retention", {
        days: 7,
        request_key: "ui_key-retention-fail",
      });
      return {
        result,
        retention: getUser(db)?.retention_days,
        left: deleteAts(db).length,
      };
    });
    expect(outcome.result).toMatchObject({ result: { status: "ok" } });
    expect(outcome.retention).toBe(7);
    expect(outcome.left).toBe(1);
  });

  it("refuses a period that is not one of the choices", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      return t.userCall("change_retention", {
        days: 3,
        request_key: "ui_key-retention-3",
      });
    });
    expect(outcome).toMatchObject({ result: { status: "invalid_input" } });
  });

  it("waits for the user's approval when an agent asks, then changes the period", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const before = getUser(db)?.retention_days;
      const asked = await t.agentCall("change_retention", {
        days: 1,
        request_key: "key-retention-agent",
      });
      const whileWaiting = getUser(db)?.retention_days;
      const approved = await t.userCall("approve", {
        approval_id: onlyApprovalId(db),
      });
      return {
        asked,
        approved,
        before,
        whileWaiting,
        after: getUser(db)?.retention_days,
      };
    });
    expect(outcome.asked).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
    expect(outcome.whileWaiting).toBe(outcome.before);
    expect(outcome.approved).toMatchObject({ result: { status: "ok" } });
    expect(outcome.after).toBe(1);
  });
});

describe("list_sessions and revoke_session", () => {
  it("lists logins with the current one marked, and signs another one out", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const other = newId(SessionId);
      insertSession(db, {
        id: other,
        token_hash: `hash-${randomPart(8)}`,
        device_name: "Other browser",
        last_used_at: 5_000,
        expires_at: Number.MAX_SAFE_INTEGER,
      });
      const before = await t.userCall("list_sessions", {});
      const revoked = await t.userCall("revoke_session", { session_id: other });
      const again = await t.userCall("revoke_session", { session_id: other });
      const after = await t.userCall("list_sessions", {});
      return { before, revoked, again, after };
    });
    const Sessions = z.object({
      result: z.object({
        data: z.object({
          sessions: z.array(
            z.object({ device_name: z.string(), current: z.boolean() }),
          ),
        }),
      }),
    });
    expect(
      Sessions.parse(outcome.before).result.data.sessions.map((s) => [
        s.device_name,
        s.current,
      ]),
    ).toEqual([
      ["Other browser", false],
      ["Test", true],
    ]);
    expect(outcome.revoked).toMatchObject({ result: { status: "ok" } });
    expect(outcome.again).toMatchObject({ result: { status: "not_found" } });
    expect(Sessions.parse(outcome.after).result.data.sessions).toHaveLength(1);
  });
});
