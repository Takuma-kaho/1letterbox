// Compact, neutral action next to an address or integration heading.
import { Plus } from "lucide-react";
import styles from "./AddButton.module.css";
export function AddButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.add}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}
