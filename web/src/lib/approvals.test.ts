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

  it("says in the row the new value of a permission or sender kind, or opens the drawer", () => {
    const permission = (
      details: Record<string, string>,
      extra: Partial<ApprovalItem> = {},
    ) =>
      operationItem("change_permission", {
        address: null,
        details: Object.entries(details).map(([name, value]) => ({
          name,
          value,
        })),
        ...extra,
      });
    const cases: [ApprovalItem, string][] = [
      [
        permission({ item: "daily_send_limit", action: "set", limit: "50" }),
        "1日に送れる数を変更：50",
      ],
      [
        permission({
          item: "send_rule",
          action: "add",
          recipient: "@example.com",
        }),
        "自動承認する宛先を追加：@example.com",
      ],
      [
        permission({ item: "links", action: "set", mode: "all" }),
        "メール内リンクの受け渡しを変更：すべて",
      ],
      [
        permission(
          { item: "confirm", action: "set", mode: "none" },
          { service: "GitHub" },
        ),
        "GitHub の認証コードを変更：自動承認",
      ],
      [
        permission(
          {
            item: "view_rule",
            action: "add",
            sender: "boss@example.com",
            mail_kind: "notice",
          },
          { address: "shop@agent.example.com" },
        ),
        "読めるメールを追加：shop@agent.example.com / boss@example.com / お知らせ",
      ],
      [
        operationItem("set_sender_kind", {
          details: [
            { name: "sender", value: "news@example.com" },
            { name: "kind", value: "personal" },
          ],
        }),
        "news@example.com の種類を変更：やり取り",
      ],
    ];
    for (const [item, headline] of cases) {
      expect(approvalHeadline("ja", item)).toBe(headline);
      expect(needsReviewBeforeApprove(item)).toBe(false);
    }
    for (const item of [
      permission({ item: "daily_send_limit", action: "set" }),
      permission({ item: "confirm", action: "set", mode: "none" }),
      permission({ item: "view_rule", action: "add" }),
      operationItem("set_sender_kind"),
    ]) {
      expect(needsReviewBeforeApprove(item)).toBe(true);
    }
  });
});
