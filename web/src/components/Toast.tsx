// Shared high-contrast toast notice supporting semantic tones, animated icon
// feedback (fade + rotate + blur + Y-bob + stroke-draw), and optional undo
// actions (I01, I12).
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cx } from "./cx";
import styles from "./Toast.module.css";

export type ToastTone = "success" | "danger" | "neutral";

export type ToastProps = {
  message: string | null;
  tone?: ToastTone;
  triggerKey?: number;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  dismissLabel?: string;
};

export function Toast({
  message,
  tone = "success",
  triggerKey,
  actionLabel,
  onAction,
  onDismiss,
  dismissLabel = "Close",
}: ToastProps) {
  const [iconState, setIconState] = useState<"out" | "in">("out");
  const iconRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (message === null) return;
    setIconState("out");
    const frame = window.requestAnimationFrame(() => {
      if (iconRef.current !== null) void iconRef.current.offsetWidth;
      setIconState("in");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [message, tone, triggerKey]);

  if (message === null) return null;

  return (
    <div
      key={triggerKey ?? message}
      role="status"
      aria-live="polite"
      className={styles.toast}
    >
      <span
        className={cx(styles.iconBadge, styles[`tone_${tone}`])}
        aria-hidden="true"
      >
        <span ref={iconRef} className={styles.iconAnim} data-state={iconState}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {tone === "danger" ? (
              <path pathLength={20} d="M18 6 6 18M6 6l12 12" />
            ) : (
              <path pathLength={20} d="M4.5 12.75l5 5 10-10.5" />
            )}
          </svg>
        </span>
      </span>

      <span className={styles.message}>{message}</span>

      {actionLabel !== undefined && onAction !== undefined && (
        <button
          type="button"
          className={styles.actionButton}
          onClick={onAction}
        >
          {actionLabel}
        </button>
      )}

      {onDismiss !== undefined && (
        <button
          type="button"
          aria-label={dismissLabel}
          className={styles.dismissButton}
          onClick={onDismiss}
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
