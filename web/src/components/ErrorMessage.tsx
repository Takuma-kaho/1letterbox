// Shared error banner for operation or connection failures (E01-E04, etc.).
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { AlertCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx";
import styles from "./ErrorMessage.module.css";

export type ErrorMessageProps = {
  message: string;
  action?: ReactNode;
  className?: string;
};

export function ErrorMessage({
  message,
  action,
  className,
}: ErrorMessageProps) {
  return (
    <div role="alert" className={cx(styles.box, className)}>
      <div className={styles.body}>
        <AlertCircle
          size={16}
          strokeWidth={1.75}
          className={styles.icon}
          aria-hidden="true"
        />
        <span>{message}</span>
      </div>
      {action !== undefined && <div className={styles.action}>{action}</div>}
    </div>
  );
}
