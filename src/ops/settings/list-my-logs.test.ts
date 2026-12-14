import { describe, expect, it } from "vitest";
import { withDb } from "../../../test/helpers/db";
import { agentCaller } from "../../../test/helpers/executor";
import { agentRow } from "../../../test/helpers/rows";

type Logs = {
  logs: { at: string; operation: string | null; result: string }[];
  next_cursor: string | null;
};

function dataOf(outcome: unknown): Logs {
  if (typeof outcome === "object" && outcome !== null && "result" in outcome) {
    const { result } = outcome;
    if (typeof result === "object" && result !== null && "data" in result) {
      // The test reads the shape it expects. The assertions check it.
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- Test helper.
      return result.data as Logs;
    }
  }
  throw new Error("no data");
}

describe("list_my_logs", () => {
  it("lists the caller's own calls, newest first, with times as ISO text", async () => {
    const outcome = await withDb(async (db) => {
      const caller = await agentCaller(db);
      await caller.call("list_my_logs");
      caller.clock.advance(1_000);
      await caller.call("unknown_tool");
      caller.clock.advance(1_000);
      return caller.call("list_my_logs");
    });
    const data = dataOf(outcome);
    expect(data.logs.map((l) => [l.operation, l.result])).toEqual([
      [null, "not_available"],
      ["list_my_logs", "ok"],
    ]);
    expect(data.logs[0]?.at).toBe("2026-11-30T00:00:01.000Z");
    expect(data.next_cursor).toBeNull();
  });

  it("does not list other agents' calls", async () => {
    const outcome = await withDb(async (db) => {
      const other = await agentCaller(db, agentRow(), "other-key-0123456789");
      await other.call("list_my_logs");
      return (await agentCaller(db)).call("list_my_logs");
    });
    expect(dataOf(outcome).logs).toEqual([]);
  });

  it("pages with next_cursor and says there are more", async () => {
    const [first, second] = await withDb(async (db) => {
      const caller = await agentCaller(db);
      for (let i = 0; i < 3; i++) {
        await caller.call("list_my_logs", { limit: 100 });
        caller.clock.advance(1_000);
      }
      const page1 = await caller.call("list_my_logs", { limit: 2 });
      const cursor = dataOf(page1).next_cursor;
      return [
        page1,
        await caller.call("list_my_logs", { limit: 2, cursor }),
      ] as const;
    });
    expect(first).toMatchObject({ result: { message_id: "A22" } });
    expect(dataOf(first).logs).toHaveLength(2);
    // The first page's own call is newer than the cursor, so only the oldest call is left.
    expect(dataOf(second).logs).toHaveLength(1);
    expect(second).toMatchObject({ result: { message_id: "A23" } });
  });

  it("lists only calls at or after since", async () => {
    const outcome = await withDb(async (db) => {
      const caller = await agentCaller(db);
      await caller.call("list_my_logs");
      caller.clock.advance(60_000);
      return caller.call("list_my_logs", { since: "2026-11-30T00:00:30Z" });
    });
    expect(dataOf(outcome).logs).toEqual([]);
  });

  it("returns invalid_input for a broken cursor or time", async () => {
    const outcomes = await withDb(async (db) => {
      const caller = await agentCaller(db);
      return [
        await caller.call("list_my_logs", { cursor: "broken" }),
        await caller.call("list_my_logs", { since: "yesterday" }),
      ];
    });
    expect(outcomes).toMatchObject([
      {
        result: {
          status: "invalid_input",
          message_params: { field: "cursor" },
        },
      },
      {
        result: { status: "invalid_input", message_params: { field: "since" } },
      },
    ]);
  });
});
