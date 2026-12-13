// Shared button primitive with five semantic variants.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import type { MouseEventHandler, ReactNode } from "react";
import { cx } from "./cx";
import styles from "./Button.module.css";

export type ButtonVariant =
  "primary" | "secondary" | "ghost" | "danger" | "danger-ghost";

export type ButtonProps = {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  type?: "button" | "submit" | "reset";
  /** The form a submit button outside it sends, such as one in a popup's footer. */
  form?: string;
  disabled?: boolean;
  isLoading?: boolean;
  icon?: ReactNode;
  ariaLabel?: string;
  className?: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  children?: ReactNode;
};

export function Button({
  variant = "secondary",
  size = "md",
  type = "button",
  form,
  disabled = false,
  isLoading = false,
  icon,
  ariaLabel,
  className,
  onClick,
  children,
}: ButtonProps) {
  return (
    <button
      type={type}
      form={form}
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      aria-label={ariaLabel}
      onClick={onClick}
      className={cx(
        styles.button,
        styles[`variant_${variant}`],
        styles[`size_${size}`],
        className,
      )}
    >
      {icon !== undefined && (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </button>
  );
}
