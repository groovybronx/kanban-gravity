import { type ReactNode, useEffect, useRef } from "react";

export interface ModalShellProps {
  onClose: () => void;
  header: ReactNode;
  children: ReactNode;
  maxWidth?: number;
  modalClassName?: string;
  ariaLabel?: string;
  closeLabel?: string;
}

export function ModalShell({
  onClose,
  header,
  children,
  maxWidth,
  modalClassName,
  ariaLabel,
  closeLabel = "Close",
}: ModalShellProps) {
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      const dialogs = document.querySelectorAll<HTMLElement>(
        '[role="dialog"][aria-modal="true"]',
      );
      const topmost = dialogs.item(dialogs.length - 1);
      if (topmost && backdropRef.current && topmost !== backdropRef.current) {
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      ref={backdropRef}
      className="kg-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={modalClassName ? `kg-modal ${modalClassName}` : "kg-modal"}
        style={maxWidth ? { maxWidth } : undefined}
      >
        <div className="kg-modal-header">
          {header}
          <button
            type="button"
            className="kg-btn kg-btn-sm kg-btn-icon"
            onClick={onClose}
            aria-label={closeLabel}
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
