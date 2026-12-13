// Shared accessible toggle switch primitive.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { useId } from "react";
import { cx } from "./cx";
import styles from "./Switch.module.css";

export type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
};

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  className,
}: SwitchProps) {
  const labelId = useId();
  return (
    <div className={cx(styles.row, className)}>
      <div className={styles.labels}>
        <span id={labelId} className={styles.label}>
          {label}
        </span>
        {description !== undefined && (
          <span className={styles.description}>{description}</span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(styles.track, checked && styles.trackChecked)}
      >
        <span className={styles.thumb} aria-hidden="true" />
      </button>
    </div>
  );
}
