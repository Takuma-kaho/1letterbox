// delete_all_data: every file and every row is deleted, files first.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { approvalHarness, ownAddress } from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { mailRow, userRow } from "../../../test/helpers/rows";
import { UserId, newId, randomPart } from "../../shared/ids";
import type { Db } from "../../store/db";
import { insertMail } from "../../store/mails";
import { insertUser } from "../../store/users";
import {
  deleteAllData,
  deleteAllRows,
  deleteFilesWithPrefix,
} from "./delete-all-data";

const Count = z.object({ n: z.number() });
const TableName = z.object({ name: z.string() });

function rowCounts(db: Db): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { name } of db.all(
    TableName,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  )) {
    out[name] = db.first(Count, `SELECT COUNT(*) AS n FROM "${name}"`)?.n ?? 0;
  }
  return out;
}

async function keysUnder(prefix: string): Promise<string[]> {
  const listed = await env.FILES.list({ prefix });
  return listed.objects.map((o) => o.key);
}

describe("delete_all_data", () => {
  it("deletes the user's files and every row, and leaves other files alone", async () => {
    const userId = newId(UserId);
    const other = `usr_${randomPart(16)}/kept`;
    await env.FILES.put(other, "x");
    const outcome = await withDb(async (db) => {
      insertUser(db, userRow({ id: userId }));
      const t = await approvalHarness(
        db,
        [deleteAllData],
        undefined,
        undefined,
        {
          files: env.FILES,
        },
      );
      const addressId = ownAddress(db, t.agent.id);
      for (let i = 0; i < 3; i++) {
        const mail = mailRow({ address_id: addressId });
        const key = `${userId}/${mail.id}/raw`;
        insertMail(db, { ...mail, raw_key: key });
        await env.FILES.put(key, "raw");
      }
      // A raw mail put before its row, as receiving does.
      await env.FILES.put(`${userId}/m_in_flight/raw`, "raw");
      const result = await t.userCall("delete_all_data", {});
      const again = await t.userCall("delete_all_data", {});
      return { result, again, counts: rowCounts(db) };
    });
    expect(outcome.result).toMatchObject({ result: { status: "ok" } });
    // The login is gone too, so the screen is signed out.
    expect(outcome.again).toEqual({ kind: "unauthorized" });
    expect(Object.values(outcome.counts).every((n) => n === 0)).toBe(true);
    expect(outcome.counts).toHaveProperty("mails");
    expect(await keysUnder(`${userId}/`)).toEqual([]);
    expect(await keysUnder(other)).toEqual([other]);
  });

  it("is not a tool an agent can call", async () => {
    const outcome = await withDb(async (db) => {
      insertUser(db, userRow());
      const t = await approvalHarness(db, [deleteAllData]);
      return t.agentCall("delete_all_data", {});
    });
    expect(outcome).toMatchObject({ result: { status: "not_available" } });
  });

  it("keeps the rows when deleting files stops part way, so it can run again", async () => {
    const counts = await withDb(async (db) => {
      insertUser(db, userRow());
      const t = await approvalHarness(
        db,
        [deleteAllData],
        undefined,
        undefined,
        {
          files: {
            ...env.FILES,
            list: () => Promise.reject(new Error("R2 is down")),
          },
        },
      );
      const outcome = await t.userCall("delete_all_data", {});
      return { outcome, counts: rowCounts(db) };
    });
    expect(counts.outcome).toEqual({ kind: "failed" });
    expect(counts.counts.users).toBe(1);
    expect(counts.counts.agents).toBe(1);
  });
});

describe("deleteFilesWithPrefix", () => {
  it("deletes more files than one list returns", async () => {
    const prefix = `usr_${randomPart(16)}/`;
    const deleted: string[][] = [];
    const pages = [
      {
        objects: [{ key: `${prefix}a` }, { key: `${prefix}b` }],
        truncated: true,
      },
      { objects: [{ key: `${prefix}c` }], truncated: false },
    ];
    await deleteFilesWithPrefix(
      {
        list: () => {
          const page = pages.shift() ?? { objects: [], truncated: false };
          return Promise.resolve(z.any().parse(page));
        },
        delete: (keys) => {
          deleted.push(z.array(z.string()).parse(keys));
          return Promise.resolve();
        },
      },
      prefix,
    );
    expect(deleted).toEqual([[`${prefix}a`, `${prefix}b`], [`${prefix}c`]]);
  });
});

describe("deleteAllRows", () => {
  it("empties tables linked to each other in any order", async () => {
    const counts = await withDb(async (db) => {
      insertUser(db, userRow());
      const t = await approvalHarness(db, []);
      ownAddress(db, t.agent.id);
      db.transaction(() => {
        deleteAllRows(db);
      });
      return rowCounts(db);
    });
    expect(Object.values(counts).every((n) => n === 0)).toBe(true);
  });
});
