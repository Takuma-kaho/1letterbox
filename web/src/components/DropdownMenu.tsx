// Shared shadowless dropdown action menu for row actions. Portals the menu
// to document.body so scrolling tables and modals never clip menu items.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { MoreHorizontal } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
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

type MenuCoords = {
  top: number;
  left?: number;
  right?: number;
};

export function DropdownMenu({
  triggerLabel,
  triggerIcon,
  items,
  align = "right",
}: DropdownMenuProps) {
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
    setCoords(
      align === "left"
        ? { top, left: rect.left }
        : { top, right: Math.max(8, window.innerWidth - rect.right) },
    );
  }, [align]);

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

  return (
    <div ref={containerRef} className={styles.wrap}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className={styles.trigger}
      >
        {triggerIcon ?? <MoreHorizontal size={16} strokeWidth={1.75} />}
      </button>
      {isOpen &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className={styles.menu}
            style={
              coords === null
                ? undefined
                : {
                    top: `${coords.top}px`,
                    ...(coords.left !== undefined
                      ? { left: `${coords.left}px` }
                      : {}),
                    ...(coords.right !== undefined
                      ? { right: `${coords.right}px` }
                      : {}),
                  }
            }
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
          </div>,
          document.body,
        )}
    </div>
  );
}
