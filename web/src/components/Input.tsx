// Shared text input primitive without focus border highlight.
// See docs/04_design/01_external/11_ui_design.md「2-4. 動き・インタラクション」
import {
  useId,
  type ChangeEventHandler,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
} from "react";
import { cx } from "./cx";
import styles from "./Input.module.css";

export type InputProps = {
  id?: string;
  label?: string;
  value: string;
  onChange: ChangeEventHandler<HTMLInputElement>;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  type?: "text" | "search" | "email" | "password" | "number";
  min?: number;
  max?: number;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  mono?: boolean;
  error?: string;
  prefixIcon?: ReactNode;
  ariaLabel?: string;
  className?: string;
};

export function Input({
  id,
  label,
  value,
  onChange,
  onBlur,
  onKeyDown,
  type = "text",
  min,
  max,
  name,
  placeholder,
  disabled = false,
  mono = false,
  error,
  prefixIcon,
  ariaLabel,
  className,
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;
  const hasError = error !== undefined && error !== "";

  return (
    <div className={cx(styles.field, className)}>
      {label !== undefined && (
        <label className={styles.label} htmlFor={inputId}>
          {label}
        </label>
      )}
      <div className={cx(styles.control, hasError && styles.controlError)}>
        {prefixIcon !== undefined && (
          <span className={styles.prefix} aria-hidden="true">
            {prefixIcon}
          </span>
        )}
        <input
          id={inputId}
          type={type}
          min={min}
          max={max}
          name={name}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-invalid={hasError || undefined}
          aria-describedby={hasError ? errorId : undefined}
          className={cx(styles.input, mono && styles.mono)}
        />
      </div>
      {hasError && (
        <p id={errorId} role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
