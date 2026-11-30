import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { agentCaller } from "../../test/helpers/executor";
import { findAgent } from "../store/agents";

describe("suspend_self", () => {
  it("suspends the caller with the reason self, and tells it to inform the user", async () => {
    const [outcome, agent] = await withDb(async (db) => {
      const caller = await agentCaller(db);
      return [
        await caller.call("suspend_self", { request_key: "key-0001" }),
        findAgent(db, caller.agent.id),
      ] as const;
    });
    expect(outcome).toEqual({
      kind: "result",
      result: {
        status: "ok",
        data: { status: "suspended" },
        message_id: "A21",
      },
    });
    expect(agent).toMatchObject({
      status: "suspended",
      suspended_reason: "self",
    });
  });

  it("refuses every later call with suspended", async () => {
    const outcome = await withDb(async (db) => {
      const caller = await agentCaller(db);
      await caller.call("suspend_self", { request_key: "key-0001" });
      return caller.call("list_my_logs");
    });
    expect(outcome).toMatchObject({ result: { status: "suspended" } });
  });

  it("needs a request_key", async () => {
    const outcome = await withDb(async (db) =>
      (await agentCaller(db)).call("suspend_self", {}),
    );
    expect(outcome).toMatchObject({
      result: {
        status: "invalid_input",
        message_params: { field: "request_key" },
      },
    });
  });
});
