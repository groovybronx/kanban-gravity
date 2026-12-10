import { type ReactNode, useEffect, useRef } from "react";
import { X } from "lucide-react";

export interface ModalShellProps {
  onClose: () => void;
  header: ReactNode;
  children: ReactNode;
  maxWidth?: number;
  modalClassName?: string;
  ariaLabel?: string;
  closeLabel?: string;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

let openModalCount = 0;
let savedBodyOverflow: string | null = null;

/** Lock body scroll while at least one modal is open (ref-counted for nested modals). */
export function acquireBodyScrollLock(doc: Document = document): () => void {
  if (openModalCount === 0) {
    savedBodyOverflow = doc.body.style.overflow;
    doc.body.style.overflow = "hidden";
  }
  openModalCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openModalCount = Math.max(0, openModalCount - 1);
    if (openModalCount === 0) {
      doc.body.style.overflow = savedBodyOverflow ?? "";
      savedBodyOverflow = null;
    }
  };
}

/** Return true when `backdrop` is the topmost open modal dialog in the document. */
export function isTopmostDialog(
  backdrop: HTMLElement | null,
  doc: Document = document,
): boolean {
  if (!backdrop) return false;
  const dialogs = doc.querySelectorAll<HTMLElement>(
    '[role="dialog"][aria-modal="true"]',
  );
  if (dialogs.length === 0) return false;
  return dialogs.item(dialogs.length - 1) === backdrop;
}

/** Return focusable elements inside `container`, excluding hidden/inert nodes. */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  );
  return candidates.filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-hidden") !== "true" &&
      el.tabIndex >= 0,
  );
}

/**
 * Handle `Escape` and `Tab`/`Shift+Tab` focus trapping for the topmost modal dialog.
 */
export function handleModalKeyDown(
  e: Pick<KeyboardEvent, "key" | "shiftKey" | "isComposing" | "preventDefault">,
  options: {
    backdrop: HTMLElement | null;
    modal: HTMLElement | null;
    onClose: () => void;
    doc?: Document;
  },
): boolean {
  const doc = options.doc ?? document;
  if (!isTopmostDialog(options.backdrop, doc)) {
    return false;
  }

  if (e.key === "Escape" && !e.isComposing) {
    e.preventDefault();
    options.onClose();
    return true;
  }

  if (e.key !== "Tab" || !options.backdrop) {
    return false;
  }

  const focusable = getFocusableElements(options.backdrop);
  if (focusable.length === 0) {
    e.preventDefault();
    options.modal?.focus();
    return true;
  }

  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  const active = doc.activeElement as HTMLElement | null;
  const insideModal = active ? options.backdrop.contains(active) : false;

  if (e.shiftKey) {
    if (!insideModal || active === first) {
      e.preventDefault();
      last.focus();
      return true;
    }
  } else if (!insideModal || active === last) {
    e.preventDefault();
    first.focus();
    return true;
  }

  return false;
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
  const modalRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Capture focus before React commits autoFocus on elements inside the modal.
  const previouslyFocusedRef = useRef<HTMLElement | null | undefined>(
    undefined,
  );
  if (previouslyFocusedRef.current === undefined) {
    previouslyFocusedRef.current =
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }

  useEffect(() => {
    const previouslyFocused = previouslyFocusedRef.current ?? null;
    const releaseScrollLock = acquireBodyScrollLock(document);

    const backdrop = backdropRef.current;
    if (
      backdrop &&
      (!document.activeElement || !backdrop.contains(document.activeElement))
    ) {
      const focusable = getFocusableElements(backdrop);
      if (focusable.length > 0) {
        focusable[0]!.focus({ preventScroll: true });
      } else {
        modalRef.current?.focus({ preventScroll: true });
      }
    }

    return () => {
      releaseScrollLock();
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      handleModalKeyDown(e, {
        backdrop: backdropRef.current,
        modal: modalRef.current,
        onClose: () => onCloseRef.current(),
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      ref={backdropRef}
      className="kg-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          isTopmostDialog(backdropRef.current)
        ) {
          onClose();
        }
      }}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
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
            <X size={13} strokeWidth={1.75} className="kg-icon" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
