import { describe, expect, it } from "vitest";
import { agentRow } from "../../test/helpers/rows";
import { withDb } from "../../test/helpers/db";
import { AgentId, newId } from "../shared/ids";
import { findAgent, insertAgent, suspendAgent, touchAgent } from "./agents";

describe("agents", () => {
  it("finds an agent that was inserted, with the same values", async () => {
    const row = agentRow();
    const found = await withDb((db) => {
      insertAgent(db, row);
      return findAgent(db, row.id);
    });
    expect(found).toEqual(row);
  });

  it("returns null for an unknown agent", async () => {
    expect(await withDb((db) => findAgent(db, newId(AgentId)))).toBeNull();
  });

  it("suspends an active agent with the reason", async () => {
    const row = agentRow();
    const [changed, found] = await withDb((db) => {
      insertAgent(db, row);
      return [suspendAgent(db, row.id, "self"), findAgent(db, row.id)] as const;
    });
    expect(changed).toBe(true);
    expect(found?.status).toBe("suspended");
    expect(found?.suspended_reason).toBe("self");
  });

  it("does not turn a revoked agent into a suspended one", async () => {
    const row = agentRow({ status: "revoked", revoked_at: 2_000 });
    const [changed, found] = await withDb((db) => {
      insertAgent(db, row);
      return [
        suspendAgent(db, row.id, "anomaly"),
        findAgent(db, row.id),
      ] as const;
    });
    expect(changed).toBe(false);
    expect(found?.status).toBe("revoked");
  });

  it("records the last use", async () => {
    const row = agentRow();
    const found = await withDb((db) => {
      insertAgent(db, row);
      touchAgent(db, row.id, 5_000);
      return findAgent(db, row.id);
    });
    expect(found?.last_used_at).toBe(5_000);
  });
});
