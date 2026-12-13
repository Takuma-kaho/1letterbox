import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { agentRow } from "../../test/helpers/rows";
import { ApprovalId, newId } from "../shared/ids";
import { insertAgent } from "./agents";
import {
  decideApproval,
  findApproval,
  insertApproval,
  listPendingApprovals,
  type ApprovalRow,
} from "./approval-requests";
import type { Db } from "./db";

function addApproval(db: Db, overrides: Partial<ApprovalRow> = {}) {
  const agent = agentRow();
  insertAgent(db, agent);
  const row: ApprovalRow = {
    id: newId(ApprovalId),
    agent_id: agent.id,
    kind: "operation",
    target_id: null,
    operation: "register_service",
    operation_input: { service: "Example", sender_domains: ["example.com"] },
    status: "pending",
    created_at: 1_000,
    expires_at: 601_000,
    decided_at: null,
    ...overrides,
  };
  insertApproval(db, row);
  return row;
}

describe("approval_requests", () => {
  it("keeps the operation input as it was given", async () => {
    const [row, found] = await withDb((db) => {
      const added = addApproval(db);
      return [added, findApproval(db, added.id)];
    });
    expect(found).toEqual(row);
  });

  it("decides a request once, so a double press cannot replace the first decision", async () => {
    const result = await withDb((db) => {
      const row = addApproval(db);
      return {
        first: decideApproval(db, row.id, "approved", 2_000),
        second: decideApproval(db, row.id, "rejected", 3_000),
        found: findApproval(db, row.id),
      };
    });
    expect(result.first).toBe(true);
    expect(result.second).toBe(false);
    expect(result.found).toMatchObject({
      status: "approved",
      decided_at: 2_000,
    });
  });

  it("lists only pending requests that have not expired", async () => {
    const ids = await withDb((db) => {
      const open = addApproval(db, { created_at: 2_000 });
      const first = addApproval(db, { created_at: 1_000 });
      addApproval(db, { expires_at: 5_000 });
      addApproval(db, { status: "approved" });
      return {
        listed: listPendingApprovals(db, 5_000).map((row) => row.id),
        expected: [first.id, open.id],
      };
    });
    expect(ids.listed).toEqual(ids.expected);
  });
});
