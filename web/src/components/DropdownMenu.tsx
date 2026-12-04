// Shared shadowless dropdown action menu for row actions.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "./cx";
import styles from "./DropdownMenu.module.css";

export type DropdownMenuItem = {
  id: string;
  label: string;
  tone?: "default" | "danger";
  disabled?: boolean;
  onSelect: () => void;
};

export type DropdownMenuProps = {
  triggerLabel: string;
  triggerIcon?: ReactNode;
  items: readonly DropdownMenuItem[];
  align?: "left" | "right";
};

export function DropdownMenu({
  triggerLabel,
  triggerIcon,
  items,
  align = "right",
}: DropdownMenuProps) {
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

  return (
    <div ref={containerRef} className={styles.wrap}>
      <button
        type="button"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className={styles.trigger}
      >
        {triggerIcon ?? <MoreHorizontal size={16} strokeWidth={1.75} />}
      </button>
      {isOpen && (
        <div
          role="menu"
          className={cx(
            styles.menu,
            align === "left" ? styles.alignLeft : styles.alignRight,
          )}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setIsOpen(false);
                item.onSelect();
              }}
              className={cx(
                styles.item,
                item.tone === "danger" && styles.danger,
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
