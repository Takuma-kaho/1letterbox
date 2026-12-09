import { describe, expect, it } from "vitest";
import { AgentId, ApprovalId } from "../../../src/shared/ids";
import type { ApprovalItem } from "../../../src/shared/screen-api";
import {
  approvalHeadline,
  isIrreversibleOperation,
  needsReviewBeforeApprove,
} from "./approvals";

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

function choice(name: string, suggested: boolean) {
  return {
    agent_id: AgentId.parse(`agt_${name.padEnd(16, "0")}`),
    name,
    avatar: null,
    suspended: false,
    suggested,
  };
}

describe("approval rows on Home", () => {
  it("opens the drawer only when the user still has to choose the agent", () => {
    expect(
      needsReviewBeforeApprove(
        operationItem("transfer_address", {
          agent_choices: [choice("muse", false), choice("other", false)],
        }),
      ),
    ).toBe(true);
    expect(
      needsReviewBeforeApprove(
        operationItem("share_address", {
          agent_choices: [choice("muse", true), choice("other", false)],
        }),
      ),
    ).toBe(false);
  });

  it("approves in place what the row says, even what cannot be undone", () => {
    for (const operation of [
      "resume_address",
      "change_retention",
      "delete_address",
      "disconnect_mail",
    ] as const) {
      expect(needsReviewBeforeApprove(operationItem(operation))).toBe(false);
    }
    expect(isIrreversibleOperation(operationItem("delete_address"))).toBe(true);
    expect(isIrreversibleOperation(operationItem("set_sender_kind"))).toBe(
      false,
    );
  });

  it("says in the row the period and the agent the change goes to", () => {
    expect(
      approvalHeadline(
        "ja",
        operationItem("change_retention", {
          details: [{ name: "days", value: "1" }],
        }),
      ),
    ).toBe("メールを残す期間を変更：1日");
    expect(
      approvalHeadline(
        "ja",
        operationItem("transfer_address", {
          agent_choices: [choice("muse", true)],
        }),
      ),
    ).toBe("アドレスをmuseに引き継ぎ");
  });
});
