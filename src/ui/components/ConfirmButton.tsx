import { useState } from "react";

export interface ConfirmButtonProps {
  label: string;
  confirmLabel?: string;
  cancelLabel?: string;
  disabled?: boolean;
  title?: string;
  className?: string;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmButton({
  label,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  disabled = false,
  title,
  className = "kg-btn kg-btn-danger kg-btn-sm",
  onConfirm,
}: ConfirmButtonProps) {
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <div className="kg-card-badges">
        <button
          type="button"
          className={className}
          disabled={disabled}
          onClick={() => {
            setConfirming(false);
            void onConfirm();
          }}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          className="kg-btn kg-btn-sm"
          disabled={disabled}
          onClick={() => setConfirming(false)}
        >
          {cancelLabel}
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      title={title}
      onClick={() => setConfirming(true)}
    >
      {label}
    </button>
  );
}
