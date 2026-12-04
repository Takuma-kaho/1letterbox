// Shared empty-state placeholder for lists and sections with no items.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import type { ReactNode } from "react";
import { cx } from "./cx";
import styles from "./EmptyState.module.css";

export type EmptyStateProps = {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div className={cx(styles.box, className)}>
      <p className={styles.title}>{title}</p>
      {description !== undefined && (
        <p className={styles.description}>{description}</p>
      )}
      {action !== undefined && <div className={styles.action}>{action}</div>}
    </div>
  );
}
