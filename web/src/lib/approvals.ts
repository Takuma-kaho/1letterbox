// Shared formatting helpers for ApprovalItem summaries on Home (S10) and the
// slide-in Approval drawer (S04).
import type { ApprovalItem } from "../../../src/shared/screen-api";
import { codeLabel, t, type Locale } from "./i18n";

export function detailValue(
  item: ApprovalItem,
  name: string,
): string | undefined {
  return item.details.find((d) => d.name === name)?.value;
}

/** Operations whose approval cannot be undone: the drawer marks them in red. */
export function isIrreversibleOperation(item: ApprovalItem): boolean {
  return (
    item.operation === "delete_address" || item.operation === "disconnect_mail"
  );
}

/**
 * The agent a transfer or share goes to when approved from a Home row: the
 * one the requesting agent named, when exactly one agent has that name.
 */
export function suggestedAgent(
  item: ApprovalItem,
): NonNullable<ApprovalItem["agent_choices"]>[number] | undefined {
  return item.agent_choices?.find((choice) => choice.suggested);
}

/**
 * Whether approving directly from a 1-line Home row should open the drawer
 * first: a send from a personal address, an unverified sender, a transfer
 * or share whose agent the user still has to choose, or a permission or
 * sender-kind change whose new value the row cannot say. Everything else is
 * approved in place, as the row says what it does.
 * See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
 */
export function needsReviewBeforeApprove(item: ApprovalItem): boolean {
  return (
    item.from_personal === true ||
    item.sender_verified === false ||
    (item.agent_choices !== undefined && suggestedAgent(item) === undefined) ||
    (CHANGES_NEEDING_VALUE.has(item.operation ?? "") &&
      changeOf(item) === undefined)
  );
}

/**
 * Operations whose row must say the new value to be approved in place. A
 * request whose value the row cannot say opens the drawer first.
 */
const CHANGES_NEEDING_VALUE = new Set(["change_permission", "set_sender_kind"]);

/** A part of a headline: text as it is, or the label of a code. */
type Part = { text: string } | { code: readonly [string, string] };

type Change = { key: string; params: Record<string, Part[]> };

/**
 * What a permission or sender-kind change does, as a headline key and its
 * values, or undefined when the request does not say enough to show it.
 */
function changeOf(item: ApprovalItem): Change | undefined {
  const value = (name: string): string | undefined => {
    const v = detailValue(item, name);
    return v === undefined || v === "" ? undefined : v;
  };
  const text = (v: string | null | undefined): Part[] =>
    v === undefined || v === null || v === "" ? [] : [{ text: v }];
  const code = (group: string, v: string | undefined): Part[] =>
    v === undefined ? [] : [{ code: [group, v] }];
  /** The change, when every value it names is known. */
  const make = (key: string, params: Record<string, Part[]>) =>
    Object.values(params).every((parts) => parts.length > 0)
      ? { key: `approvals.headline.permission.${key}`, params }
      : undefined;

  if (item.operation === "set_sender_kind") {
    const kind = value("kind");
    return kind === undefined || kind === "null"
      ? make("senderKindAuto", { sender: text(value("sender")) })
      : make("senderKind", {
          sender: text(value("sender")),
          kind: code("mail_kind", kind),
        });
  }
  if (item.operation !== "change_permission" || value("action") === "remove")
    return undefined;
  switch (value("item")) {
    case "view_rule":
      return make("view_rule", {
        what: [
          ...text(item.address),
          ...text(item.service),
          ...text(value("sender")),
          ...code("mail_kind", value("mail_kind")),
        ],
      });
    case "send_rule":
      return make("send_rule", { recipient: text(value("recipient")) });
    case "links":
      return make("links", { mode: code("link_mode", value("mode")) });
    case "auth_mails":
      return make("auth_mails", {
        mode: code("auth_mail_mode", value("mode")),
      });
    case "daily_send_limit":
      return make("daily_send_limit", { limit: text(value("limit")) });
    case "send_attachment":
      return make("send_attachment", {
        mode: code("send_attachment_mode", value("mode")),
      });
    case "confirm":
      return make("confirm", {
        service: text(item.service),
        mode: code("confirm_mode", value("mode")),
      });
    case undefined:
    default:
      return undefined;
  }
}

function headlineOf(locale: Locale, change: Change): string {
  const params: Record<string, string> = {};
  for (const [name, parts] of Object.entries(change.params)) {
    params[name] = parts
      .map((part) =>
        "text" in part ? part.text : codeLabel(locale, ...part.code),
      )
      .join(" / ");
  }
  return t(locale, change.key, params);
}

export function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function formatRequestedAgo(locale: Locale, elapsedMs: number): string {
  const minutes = Math.floor(Math.max(0, elapsedMs) / 60_000);
  if (minutes < 1) return t(locale, "approvals.requestedJustNow");
  if (minutes < 60) {
    return t(locale, "approvals.requestedMinutesAgo", { count: minutes });
  }
  return t(locale, "approvals.requestedHoursAgo", {
    count: Math.floor(minutes / 60),
  });
}

export function approvalHeadline(locale: Locale, item: ApprovalItem): string {
  if (item.kind === "send") {
    const subject = detailValue(item, "subject")?.trim() ?? "";
    return subject !== ""
      ? t(locale, "approvals.headline.send", { subject })
      : t(locale, "approvals.headline.sendNoSubject");
  }
  if (item.kind === "attachment") {
    return t(locale, "approvals.headline.attachment", {
      subject: detailValue(item, "subject")?.trim() ?? "",
    });
  }
  if (item.kind === "code") {
    return item.service !== null && item.service !== ""
      ? t(locale, "approvals.headline.code", { service: item.service })
      : t(locale, "approvals.kind.code");
  }
  if (item.operation === "change_retention") {
    const days = detailValue(item, "days");
    if (days !== undefined) {
      return t(locale, "approvals.headline.change_retention", {
        period: t(locale, `general.retention.${days}`),
      });
    }
  }
  if (
    item.operation === "transfer_address" ||
    item.operation === "share_address"
  ) {
    const agent = suggestedAgent(item);
    if (agent !== undefined) {
      return t(locale, `approvals.headline.${item.operation}`, {
        agent: agent.name,
      });
    }
  }
  const change = changeOf(item);
  if (change !== undefined) return headlineOf(locale, change);
  if (item.operation !== null) {
    return t(locale, `home.activity.op.${item.operation}`);
  }
  return t(locale, "approvals.kind.operation");
}

export function approvalSubline(item: ApprovalItem): string {
  if (item.kind === "send") {
    return detailValue(item, "to") ?? item.address ?? "";
  }
  if (item.kind === "code") {
    return item.address ?? item.service ?? "";
  }
  if (item.kind === "attachment") {
    return detailValue(item, "from") ?? item.address ?? "";
  }
  return item.address ?? item.service ?? "";
}
