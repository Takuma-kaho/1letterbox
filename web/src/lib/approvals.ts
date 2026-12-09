// Shared formatting helpers for ApprovalItem summaries on Home (S10) and the
// slide-in Approval drawer (S04).
import type { ApprovalItem } from "../../../src/shared/screen-api";
import { t, type Locale } from "./i18n";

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
 * Whether approving directly from a 1-line Home row should open the drawer
 * first: a send from a personal address, an unverified sender, an operation
 * that needs the user to choose an agent, or one that cannot be undone.
 * See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
 */
export function needsReviewBeforeApprove(item: ApprovalItem): boolean {
  return (
    item.from_personal === true ||
    item.sender_verified === false ||
    item.agent_choices !== undefined ||
    isIrreversibleOperation(item)
  );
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
  if (item.kind === "code") {
    return item.service !== null && item.service !== ""
      ? t(locale, "approvals.headline.code", { service: item.service })
      : t(locale, "approvals.kind.code");
  }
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
  return item.address ?? item.service ?? "";
}
