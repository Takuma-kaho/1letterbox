// Sliding segmented control primitive for mutually exclusive options (e.g.
// Always approve / Auto-approve, Image / Emoji, All / Filtered). Measures the
// active button once mounted so uneven label widths animate smoothly without
// jumping on initial render.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cx } from "./cx";
import styles from "./SegmentedControl.module.css";

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  badge?: string;
  badgeTone?: "success" | "accent";
};

export type SegmentedControlProps<T extends string> = {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  roleMode?: "radiogroup" | "tablist";
  variant?: "pill" | "rect";
  size?: "sm" | "md" | "lg";
  fullWidth?: boolean;
  disabled?: boolean;
  className?: string;
};

type ThumbRect = {
  left: number;
  width: number;
};

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  roleMode = "radiogroup",
  variant = "pill",
  size = "md",
  fullWidth = false,
  disabled = false,
  className,
}: SegmentedControlProps<T>) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [thumb, setThumb] = useState<ThumbRect | null>(null);
  const [animated, setAnimated] = useState(false);
  const hasMeasuredRef = useRef(false);

  const measure = useCallback(
    (shouldAnimate: boolean) => {
      const btn = btnRefs.current.get(value);
      if (btn === undefined) return;
      const width = btn.offsetWidth;
      const left = btn.offsetLeft;
      if (width <= 0) return;
      setAnimated(shouldAnimate);
      setThumb({ left, width });
      hasMeasuredRef.current = true;
    },
    [value],
  );

  useLayoutEffect(() => {
    measure(hasMeasuredRef.current);
  }, [measure, options]);

  const onResize = useEffectEvent(() => measure(false));
  useEffect(() => {
    const node = rootRef.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(onResize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={rootRef}
      role={roleMode}
      aria-label={ariaLabel}
      className={cx(
        styles.root,
        variant === "rect" ? styles.rect : styles.pill,
        fullWidth && styles.fullWidth,
        disabled && styles.disabled,
        className,
      )}
    >
      {thumb !== null && (
        <span
          aria-hidden="true"
          className={cx(
            styles.thumb,
            variant === "rect" ? styles.thumbRect : styles.thumbPill,
            animated && styles.thumbAnimated,
          )}
          style={{
            width: `${thumb.width}px`,
            transform: `translateX(${thumb.left}px)`,
          }}
        />
      )}
      {options.map((option) => {
        const active = option.value === value;
        const roleProps =
          roleMode === "tablist"
            ? { role: "tab" as const, "aria-selected": active }
            : { role: "radio" as const, "aria-checked": active };
        return (
          <button
            key={option.value}
            ref={(el) => {
              if (el !== null) btnRefs.current.set(option.value, el);
              else btnRefs.current.delete(option.value);
            }}
            type="button"
            {...roleProps}
            disabled={disabled}
            onClick={() => {
              if (!active) onChange(option.value);
            }}
            className={cx(
              styles.option,
              size === "sm"
                ? styles.optionSm
                : size === "lg"
                  ? styles.optionLg
                  : styles.optionMd,
              active && styles.optionActive,
              active && thumb === null && styles.optionFallbackActive,
              variant === "rect" ? styles.optionRect : styles.optionPill,
            )}
          >
            <span>{option.label}</span>
            {option.badge !== undefined && (
              <span
                className={cx(
                  styles.badge,
                  option.badgeTone === "accent" && styles.badgeAccent,
                )}
              >
                {option.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
