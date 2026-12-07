// Shared status tag requiring both an icon and text label so state is never
// conveyed by color alone.
// See docs/04_design/01_external/11_ui_design.md「1-2. 方針」「5-1. 共通部品一覧」
import type { ReactNode } from "react";
import { cx } from "./cx";
import styles from "./StatusTag.module.css";

export type StatusTagTone =
  "neutral" | "success" | "accent" | "warning" | "danger";

export type StatusTagProps = {
  icon: ReactNode;
  label: string;
  tone?: StatusTagTone;
  pill?: boolean;
  className?: string;
};

export function StatusTag({
  icon,
  label,
  tone = "neutral",
  pill = false,
  className,
}: StatusTagProps) {
  return (
    <span
      className={cx(
        styles.tag,
        styles[`tone_${tone}`],
        pill && styles.pill,
        className,
      )}
    >
      <span className={styles.icon} aria-hidden="true">
        {icon}
      </span>
      <span>{label}</span>
    </span>
  );
}
