import { useEffect, useRef, useState } from "react";

export interface ConfirmButtonProps {
  label: string;
  confirmLabel?: string;
  pendingLabel?: string;
  cancelLabel?: string;
  disabled?: boolean;
  title?: string;
  className?: string;
  onConfirm: () => boolean | void | Promise<boolean | void>;
}

export interface ConfirmExecutionCallbacks {
  isDisabled: () => boolean;
  isInFlight: () => boolean;
  setInFlight: (inFlight: boolean) => void;
  setPending: (pending: boolean) => void;
  setConfirming: (confirming: boolean) => void;
  isMounted?: () => boolean;
}

/**
 * Execute `onConfirm` with synchronous double-click protection and error-safe
 * state recovery (closes confirmation only on success, restores usable buttons on error).
 */
export async function executeConfirmAction(
  onConfirm: () => boolean | void | Promise<boolean | void>,
  callbacks: ConfirmExecutionCallbacks,
): Promise<boolean> {
  if (callbacks.isDisabled() || callbacks.isInFlight()) {
    return false;
  }
  const isMounted = callbacks.isMounted ?? (() => true);
  callbacks.setInFlight(true);
  callbacks.setPending(true);
  try {
    const result = await onConfirm();
    if (result === false) {
      return false;
    }
    if (isMounted()) {
      callbacks.setConfirming(false);
    }
    return true;
  } catch {
    // Keep confirmation open and re-enable controls so the user can retry or cancel.
    return false;
  } finally {
    callbacks.setInFlight(false);
    if (isMounted()) {
      callbacks.setPending(false);
    }
  }
}

export function ConfirmButton({
  label,
  confirmLabel = "Confirm",
  pendingLabel,
  cancelLabel = "Cancel",
  disabled = false,
  title,
  className = "kg-btn kg-btn-danger kg-btn-sm",
  onConfirm,
}: ConfirmButtonProps) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (confirming) {
    const isBusy = disabled || pending;
    return (
      <div className="kg-card-badges">
        <button
          type="button"
          className={className}
          disabled={isBusy}
          aria-busy={pending}
          onClick={() => {
            void executeConfirmAction(onConfirm, {
              isDisabled: () => disabled,
              isInFlight: () => inFlightRef.current,
              setInFlight: (v) => {
                inFlightRef.current = v;
              },
              setPending,
              setConfirming,
              isMounted: () => mountedRef.current,
            });
          }}
        >
          {pending ? (pendingLabel ?? `${confirmLabel}…`) : confirmLabel}
        </button>
        <button
          type="button"
          className="kg-btn kg-btn-sm"
          disabled={pending}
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
      disabled={disabled || pending}
      title={title}
      onClick={() => setConfirming(true)}
    >
      {label}
    </button>
  );
}
