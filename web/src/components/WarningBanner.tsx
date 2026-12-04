// Shared warning banner for W01-W08 and the strong left-bordered W09 variant.
// See docs/04_design/01_external/11_ui_design.md「3-3. 警告の帯」「5-1. 共通部品一覧」
import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx";
import styles from "./WarningBanner.module.css";

export type WarningBannerProps = {
  message: string;
  emphasis?: "default" | "strong";
  action?: ReactNode;
  className?: string;
};

export function WarningBanner({
  message,
  emphasis = "default",
  action,
  className,
}: WarningBannerProps) {
  return (
    <div
      role="alert"
      className={cx(
        styles.banner,
        emphasis === "strong" && styles.strong,
        className,
      )}
    >
      <div className={styles.body}>
        <AlertTriangle
          size={16}
          strokeWidth={1.75}
          className={styles.icon}
          aria-hidden="true"
        />
        <span className={styles.message}>{message}</span>
      </div>
      {action !== undefined && <div className={styles.action}>{action}</div>}
    </div>
  );
}
