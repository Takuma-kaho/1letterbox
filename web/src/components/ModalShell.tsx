// Shared modal shell providing unified backdrop fade, spring scale entrance,
// fixed height archetypes (panel / command / compact), backdrop click-to-close,
// and Escape key handling.
// See docs/04_design/01_external/11_ui_design.md「4. ポップアップ（モーダル）の共通規範」
import { useEffect, type ReactNode } from "react";
import { cx } from "./cx";
import styles from "./ModalShell.module.css";

export type ModalShellSize = "panel" | "command" | "compact";

export type ModalShellProps = {
  open: boolean;
  onClose: () => void;
  size: ModalShellSize;
  ariaLabelledBy?: string | undefined;
  ariaLabel?: string | undefined;
  closeOnEscape?: boolean | undefined;
  dialogClassName?: string | undefined;
  children: ReactNode;
};

export function ModalShell({
  open,
  onClose,
  size,
  ariaLabelledBy,
  ariaLabel,
  closeOnEscape = true,
  dialogClassName,
  children,
}: ModalShellProps) {
  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !document.querySelector("dialog[open], [data-popup-layer]")
      )
        onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeOnEscape, onClose]);

  if (!open) return null;

  return (
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-label={ariaLabel}
        className={cx(styles.dialog, styles[`size_${size}`], dialogClassName)}
      >
        {children}
      </div>
    </div>
  );
}
