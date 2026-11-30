import { describe, expect, it } from "vitest";
import { withDb } from "../helpers/db";
import { agentWithAddress } from "../helpers/mailbox";
import { AddressId, newId } from "../../src/shared/ids";

function count(outcome: unknown): number {
  if (
    typeof outcome === "object" &&
    outcome !== null &&
    "result" in outcome &&
    typeof outcome.result === "object" &&
    outcome.result !== null &&
    "data" in outcome.result &&
    typeof outcome.result.data === "object" &&
    outcome.result.data !== null &&
    "mails" in outcome.result.data &&
    Array.isArray(outcome.result.data.mails)
  )
    return outcome.result.data.mails.length;
  throw new Error("Not a list result.");
}

describe("SEC01 list_mails stays within the agent's reach", () => {
  it("SEC01 does not list mails of another agent's address", async () => {
    const outcome = await withDb(async (db) => {
      const other = await agentWithAddress(db);
      other.add();
      const me = await agentWithAddress(db);
      return me.caller.call("list_mails");
    });
    expect(count(outcome)).toBe(0);
  });

  it("SEC01 returns not_found for another agent's address and for an address that does not exist", async () => {
    const outcomes = await withDb(async (db) => {
      const other = await agentWithAddress(db);
      const me = await agentWithAddress(db);
      return [
        await me.caller.call("list_mails", { address_id: other.addressId }),
        await me.caller.call("list_mails", { address_id: newId(AddressId) }),
      ];
    });
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({
        result: { status: "not_found", message_id: "A07" },
      });
  });
});
