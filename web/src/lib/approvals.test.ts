import { describe, expect, it } from "vitest";
import { ApprovalId } from "../../../src/shared/ids";
import type { ApprovalItem } from "../../../src/shared/screen-api";
import { isIrreversibleOperation, needsReviewBeforeApprove } from "./approvals";

function operationItem(
  operation: ApprovalItem["operation"],
  extra: Partial<ApprovalItem> = {},
): ApprovalItem {
  return {
    approval_id: ApprovalId.parse("req_0000000000000001"),
    agent_name: "Research",
    kind: "operation",
    service: null,
    address: "shop@agent.example.com",
    sender_verified: null,
    operation,
    details: [],
    created_at: "2026-12-09T00:00:00Z",
    expires_at: "2026-12-09T01:00:00Z",
    ...extra,
  };
}

describe("approval rows on Home", () => {
  it("opens the drawer for operations that need a choice or cannot be undone", () => {
    expect(
      needsReviewBeforeApprove(
        operationItem("transfer_address", { agent_choices: [] }),
      ),
    ).toBe(true);
    expect(needsReviewBeforeApprove(operationItem("delete_address"))).toBe(
      true,
    );
    expect(needsReviewBeforeApprove(operationItem("disconnect_mail"))).toBe(
      true,
    );
  });

  it("keeps quick approval for other operations", () => {
    expect(needsReviewBeforeApprove(operationItem("resume_address"))).toBe(
      false,
    );
    expect(needsReviewBeforeApprove(operationItem("change_retention"))).toBe(
      false,
    );
    expect(isIrreversibleOperation(operationItem("set_sender_kind"))).toBe(
      false,
    );
  });
});
