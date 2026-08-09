import type { ReactNode } from "react";
import { Button, type ButtonVariant } from "./Button";
import { Dialog, type DialogProps } from "./Dialog";

export interface ConfirmDialogProps extends Omit<DialogProps, "children" | "footer" | "description"> {
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: Extract<ButtonVariant, "primary" | "danger">;
  confirming?: boolean;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmDialog({
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "danger",
  confirming = false,
  onConfirm,
  onClose,
  ...props
}: ConfirmDialogProps) {
  const handleConfirm = () => {
    void onConfirm();
  };

  return (
    <Dialog
      {...props}
      onClose={onClose}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={confirming}>
            {cancelLabel}
          </Button>
          <Button variant={confirmVariant} onClick={handleConfirm} loading={confirming}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm leading-6 text-luna-muted">This action cannot be undone.</p>
    </Dialog>
  );
}
