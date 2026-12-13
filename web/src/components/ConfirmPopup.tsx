// Shared confirmation popup for irreversible actions (C01-C15).
// See docs/04_design/01_external/11_ui_design.md「5-1. 共通部品一覧」
import { Button } from "./Button";
import { Popup } from "./Popup";
import { Text } from "./Text";

export type ConfirmPopupProps = {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: "primary" | "danger";
  isLoading?: boolean;
};

export function ConfirmPopup({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = "danger",
  isLoading = false,
}: ConfirmPopupProps) {
  return (
    <Popup
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      closeLabel={cancelLabel}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isLoading}>
            {cancelLabel}
          </Button>
          <Button variant={tone} onClick={onConfirm} isLoading={isLoading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <Text variant="secondary" tone="secondary">
        {message}
      </Text>
    </Popup>
  );
}
