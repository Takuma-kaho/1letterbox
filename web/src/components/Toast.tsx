// Shared toast notice supporting an optional undo action (I01, I12).
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { X } from "lucide-react";
import { Button } from "./Button";
import styles from "./Toast.module.css";

export type ToastProps = {
  message: string | null;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  dismissLabel?: string;
};

export function Toast({
  message,
  actionLabel,
  onAction,
  onDismiss,
  dismissLabel = "Close",
}: ToastProps) {
  if (message === null) return null;
  return (
    <div role="status" aria-live="polite" className={styles.toast}>
      <span className={styles.message}>{message}</span>
      {actionLabel !== undefined && onAction !== undefined && (
        <Button variant="secondary" size="sm" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
      {onDismiss !== undefined && (
        <Button
          variant="ghost"
          size="sm"
          ariaLabel={dismissLabel}
          onClick={onDismiss}
          icon={<X size={14} strokeWidth={1.75} />}
        />
      )}
    </div>
  );
}
