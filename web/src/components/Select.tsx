// Shared custom dropdown select opening below the trigger with matching width.
// Replaces native <select> so menus never overlap the trigger on macOS and
// portals the listbox to document.body so scrolling modals never clip options.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { Check, ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cx } from "./cx";
import styles from "./Select.module.css";

export type SelectOption = {
  value: string;
  label: string;
  /** Decorative mark shown before the label, in the list and on the trigger. */
  icon?: ReactNode;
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
  /** Shown while value matches no option. Without it, the first option shows. */
  placeholder?: string;
};

type MenuCoords = {
  top: number;
  left: number;
  minWidth: number;
  maxHeight: number;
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
  placeholder,
}: SelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const listboxId = `${selectId}-listbox`;
  const errorId = `${selectId}-error`;
  const hasError = error !== undefined && error !== "";

  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updateCoords = useCallback(() => {
    const trigger = triggerRef.current;
    if (trigger === null) return;
    const rect = trigger.getBoundingClientRect();
    const top = rect.bottom + 4;
    const available = Math.max(120, window.innerHeight - top - 12);
    setCoords({
      top,
      left: rect.left,
      minWidth: rect.width,
      maxHeight: Math.min(240, available),
    });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updateCoords();
  }, [isOpen, updateCoords]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      if (containerRef.current?.contains(event.target)) return;
      if (menuRef.current?.contains(event.target)) return;
      setIsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", updateCoords);
    window.addEventListener("scroll", updateCoords, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", updateCoords);
      window.removeEventListener("scroll", updateCoords, true);
    };
  }, [isOpen, updateCoords]);

  const matched = options.find((o) => o.value === value);
  const selected =
    matched ?? (placeholder === undefined ? options[0] : undefined);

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
          ref={triggerRef}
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
          <span className={styles.valueMain}>
            {selected?.icon !== undefined && (
              <span className={styles.icon}>{selected.icon}</span>
            )}
            <span
              className={cx(
                styles.valueText,
                selected === undefined && styles.placeholder,
              )}
            >
              {selected?.label ?? placeholder ?? ""}
            </span>
          </span>
          <ChevronDown
            size={14}
            strokeWidth={1.75}
            className={cx(styles.chevron, isOpen && styles.chevronOpen)}
            aria-hidden="true"
          />
        </button>

        {isOpen &&
          createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel ?? label}
              className={styles.menu}
              style={
                coords === null
                  ? undefined
                  : {
                      top: `${coords.top}px`,
                      left: `${coords.left}px`,
                      minWidth: `${coords.minWidth}px`,
                      maxHeight: `${coords.maxHeight}px`,
                    }
              }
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
                    <span className={styles.optionMain}>
                      {option.icon !== undefined && (
                        <span className={styles.icon}>{option.icon}</span>
                      )}
                      <span className={styles.optionLabel}>{option.label}</span>
                    </span>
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
            </div>,
            document.body,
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
