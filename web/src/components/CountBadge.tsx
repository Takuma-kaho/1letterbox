// Shared blue pill badge for pending counts; renders nothing when count <= 0.
// See docs/04_design/01_external/11_ui_design.md「3-1. PC」「5-1. 共通部品一覧」
import { cx } from "./cx";
import styles from "./CountBadge.module.css";

export type CountBadgeProps = {
  count: number;
  className?: string;
};

export function CountBadge({ count, className }: CountBadgeProps) {
  if (count <= 0) return null;
  return <span className={cx(styles.badge, className)}>{count}</span>;
}
