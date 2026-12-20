// Shared modal popup used across approvals, agent detail, search, register,
// and confirmations. No box-shadow, no sticky header band.
// See docs/04_design/01_external/11_ui_design.md「4. ポップアップ（モーダル）の共通規範」
import { X } from "lucide-react";
import { useEffect, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "./cx";
import styles from "./Popup.module.css";

export type PopupSize = "sm" | "md" | "lg";

export type PopupProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: PopupSize;
  closeLabel?: string;
  footer?: ReactNode;
  children: ReactNode;
};

export function Popup({
  open,
  onClose,
  title,
  size = "md",
  closeLabel = "Close",
  footer,
  children,
}: PopupProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  // Rendered at the end of the page, so a parent with a transform (such as a
  // pane that fades in) cannot shrink the backdrop to its own box.
  return createPortal(
    <div
      data-popup-layer=""
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx(styles.dialog, styles[`size_${size}`])}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <button
            type="button"
            aria-label={closeLabel}
            onClick={onClose}
            className={styles.closeButton}
          >
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <div className={styles.body}>{children}</div>
        {footer !== undefined && <div className={styles.footer}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
