// A small dot-matrix loader for work in progress (the running step of an
// update, a busy button). A 4x4 grid with the corners left out; the ring of
// dots lights in turn. It stays still for people who reduce motion.
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { cx } from "./cx";
import styles from "./MatrixLoader.module.css";

/** The dots left out, so the grid looks round. */
const CORNERS = new Set([0, 3, 12, 15]);
/** The ring of dots in the order they light. The inner four stay dim. */
const RING = [1, 2, 7, 11, 14, 13, 8, 4];
const CYCLE_MS = 1200;

export type MatrixLoaderProps = {
  /** What is in progress, for screen readers. */
  label: string;
  /** The size of one dot, in px. */
  dot?: number;
  className?: string;
};

export function MatrixLoader({ label, dot = 3, className }: MatrixLoaderProps) {
  return (
    <span
      role="status"
      aria-label={label}
      className={cx(styles.matrix, className)}
      style={{
        gridTemplateColumns: `repeat(4, ${dot}px)`,
        gridAutoRows: `${dot}px`,
        gap: `${dot}px`,
      }}
    >
      {Array.from({ length: 16 }, (_, index) => {
        if (CORNERS.has(index)) return <i key={index} className={styles.gap} />;
        const turn = RING.indexOf(index);
        return (
          <i
            key={index}
            className={turn === -1 ? styles.still : styles.dot}
            style={
              turn === -1
                ? undefined
                : {
                    animationDelay: `${Math.round((turn * CYCLE_MS) / RING.length)}ms`,
                  }
            }
          />
        );
      })}
    </span>
  );
}
