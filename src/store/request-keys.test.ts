import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { AgentId, newId } from "../shared/ids";
import {
  deleteRequestKeysBefore,
  findRequestKey,
  insertRequestKey,
} from "./request-keys";

describe("request_keys", () => {
  it("returns the stored first result", async () => {
    const agentId = newId(AgentId);
    const found = await withDb((db) => {
      insertRequestKey(db, {
        agent_id: agentId,
        request_key: "key-0001",
        operation: "suspend_self",
        result: { status: "ok" },
        created_at: 1_000,
      });
      return findRequestKey(db, agentId, "key-0001");
    });
    expect(found?.result).toEqual({ status: "ok" });
    expect(found?.operation).toBe("suspend_self");
  });

  it("keeps the same request_key of different agents apart", async () => {
    const a = newId(AgentId);
    const b = newId(AgentId);
    const found = await withDb((db) => {
      insertRequestKey(db, {
        agent_id: a,
        request_key: "key-0001",
        operation: "suspend_self",
        result: {},
        created_at: 1,
      });
      return findRequestKey(db, b, "key-0001");
    });
    expect(found).toBeNull();
  });

  it("does not allow the same request_key twice for one agent", async () => {
    const agentId = newId(AgentId);
    await withDb((db) => {
      const row = {
        agent_id: agentId,
        request_key: "key-0001",
        operation: "suspend_self",
        result: {},
        created_at: 1,
      } as const;
      insertRequestKey(db, row);
      expect(() => insertRequestKey(db, row)).toThrow(/UNIQUE|PRIMARY/);
    });
  });

  it("deletes only results made before the given time", async () => {
    const agentId = newId(AgentId);
    const [deleted, kept] = await withDb((db) => {
      insertRequestKey(db, {
        agent_id: agentId,
        request_key: "old-0001",
        operation: "suspend_self",
        result: {},
        created_at: 999,
      });
      insertRequestKey(db, {
        agent_id: agentId,
        request_key: "new-0001",
        operation: "suspend_self",
        result: {},
        created_at: 1_000,
      });
      return [
        deleteRequestKeysBefore(db, 1_000),
        findRequestKey(db, agentId, "new-0001"),
      ] as const;
    });
    expect(deleted).toBe(1);
    expect(kept).not.toBeNull();
  });
});
