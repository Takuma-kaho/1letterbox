// Shared custom dropdown select opening below the trigger with matching width.
// Replaces native <select> so menus never overlap the trigger on macOS and
// share the shadowless surface/border tokens of DropdownMenu.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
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
  onChange: (value: string) => void;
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
  const listboxId = `${selectId}-listbox`;
  const errorId = `${selectId}-error`;
  const hasError = error !== undefined && error !== "";

  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        containerRef.current !== null &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  const selected = options.find((o) => o.value === value) ?? options[0];

  function moveSelection(delta: number) {
    if (options.length === 0) return;
    const index = options.findIndex((o) => o.value === value);
    const nextIndex =
      index === -1 ? 0 : (index + delta + options.length) % options.length;
    const next = options[nextIndex];
    if (next !== undefined) onChange(next.value);
  }

  return (
    <div ref={containerRef} className={cx(styles.field, className)}>
      {label !== undefined && (
        <label className={styles.label} htmlFor={selectId}>
          {label}
        </label>
      )}
      <div className={styles.control}>
        <button
          id={selectId}
          type="button"
          role="combobox"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-invalid={hasError || undefined}
          aria-describedby={hasError ? errorId : undefined}
          onClick={() => setIsOpen((prev) => !prev)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (!isOpen) setIsOpen(true);
              else moveSelection(1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              if (!isOpen) setIsOpen(true);
              else moveSelection(-1);
            }
          }}
          className={cx(
            styles.trigger,
            isOpen && styles.triggerOpen,
            hasError && styles.triggerError,
          )}
        >
          <span className={styles.valueText}>{selected?.label ?? ""}</span>
          <ChevronDown
            size={14}
            strokeWidth={1.75}
            className={cx(styles.chevron, isOpen && styles.chevronOpen)}
            aria-hidden="true"
          />
        </button>

        {isOpen && (
          <div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel ?? label}
            className={styles.menu}
          >
            {options.map((option) => {
              const isSelected = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(option.value);
                    setIsOpen(false);
                  }}
                  className={cx(
                    styles.option,
                    isSelected && styles.optionSelected,
                  )}
                >
                  <span className={styles.optionLabel}>{option.label}</span>
                  {isSelected && (
                    <Check
                      size={14}
                      strokeWidth={1.75}
                      className={styles.check}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {hasError && (
        <p id={errorId} role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
