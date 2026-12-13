// Shared tab switcher using neutral gray selection highlights (no blue line).
// See docs/04_design/01_external/11_ui_design.md「3-1. PC」「5-1. 共通部品一覧」
import type { ReactNode } from "react";
import { CountBadge } from "./CountBadge";
import { cx } from "./cx";
import styles from "./Tabs.module.css";

export type TabItem = {
  id: string;
  label: string;
  count?: number;
  icon?: ReactNode;
};

export type TabsProps = {
  items: readonly TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  className?: string;
};

export function Tabs({
  items,
  activeId,
  onChange,
  ariaLabel,
  className,
}: TabsProps) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cx(styles.list, className)}
    >
      {items.map((item) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={cx(styles.tab, isActive && styles.active)}
          >
            {item.icon !== undefined && (
              <span className={styles.icon} aria-hidden="true">
                {item.icon}
              </span>
            )}
            <span>{item.label}</span>
            {item.count !== undefined && <CountBadge count={item.count} />}
          </button>
        );
      })}
    </div>
  );
}
