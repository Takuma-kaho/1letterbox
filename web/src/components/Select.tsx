// Shared select primitive matching Input border and focus rules.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { useId, type ChangeEventHandler } from "react";
import { cx } from "./cx";
import styles from "./Select.module.css";

export type SelectOption = {
  value: string;
  label: string;
};

export type SelectProps = {
  id?: string;
  label?: string;
  value: string;
  options: readonly SelectOption[];
  onChange: ChangeEventHandler<HTMLSelectElement>;
  disabled?: boolean;
  error?: string;
  ariaLabel?: string;
  className?: string;
};

export function Select({
  id,
  label,
  value,
  options,
  onChange,
  disabled = false,
  error,
  ariaLabel,
  className,
}: SelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const errorId = `${selectId}-error`;
  const hasError = error !== undefined && error !== "";

  return (
    <div className={cx(styles.field, className)}>
      {label !== undefined && (
        <label className={styles.label} htmlFor={selectId}>
          {label}
        </label>
      )}
      <select
        id={selectId}
        value={value}
        onChange={onChange}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={hasError || undefined}
        aria-describedby={hasError ? errorId : undefined}
        className={cx(styles.select, hasError && styles.selectError)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hasError && (
        <p id={errorId} role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
