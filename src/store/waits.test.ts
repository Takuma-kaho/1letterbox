import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { agentRow } from "../../test/helpers/rows";
import { WaitId, newId } from "../shared/ids";
import { insertAgent } from "./agents";
import type { Db } from "./db";
import { endWait, findWait, insertWait } from "./waits";

function addWait(db: Db) {
  const agent = agentRow();
  insertAgent(db, agent);
  const id = newId(WaitId);
  insertWait(db, {
    id,
    agent_id: agent.id,
    tool: "get_code",
    input: { service: "Example" },
    status: "waiting_arrival",
    approval_id: null,
    result: null,
    started_at: 1_000,
    expires_at: 301_000,
  });
  return { id, agentId: agent.id };
}

describe("waits", () => {
  it("ends a wait once, so a decided result is never replaced", async () => {
    const found = await withDb((db) => {
      const { id } = addWait(db);
      return {
        first: endWait(db, id, "done", { status: "ok" }),
        second: endWait(db, id, "cancelled", { status: "not_found" }),
        wait: findWait(db, id),
      };
    });
    expect(found.first).toBe(true);
    expect(found.second).toBe(false);
    expect(found.wait).toMatchObject({
      status: "done",
      result: { status: "ok" },
    });
  });
});
