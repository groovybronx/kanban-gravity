import type { PendingInstruction } from "../../shared/types.js";
import { ConfirmButton } from "./ConfirmButton.js";

export interface InstructionRetryActionsProps {
  instruction: PendingInstruction;
  isCoolingDown: boolean;
  disabled: boolean;
  retryLabel?: string;
  onRetry: (
    instructionId: string,
    options?: { force?: boolean; confirmDuplicate?: boolean },
  ) => void;
  onAcknowledge?: (instructionId: string) => void;
}

export function InstructionRetryActions({
  instruction,
  isCoolingDown,
  disabled,
  retryLabel = "Retry",
  onRetry,
  onAcknowledge,
}: InstructionRetryActionsProps) {
  const canRetry =
    instruction.status === "queued" || instruction.status === "failed";
  const isUncertain = instruction.status === "delivery_unknown";
  const isSending = instruction.status === "sending";
  const canAcknowledge =
    onAcknowledge !== undefined &&
    (instruction.status === "queued" ||
      instruction.status === "delivered" ||
      instruction.status === "delivery_unknown");

  if (!canRetry && !isUncertain && !isSending && !canAcknowledge) {
    return null;
  }

  return (
    <>
      {isSending && <span className="kg-chip chip-blue">Sending…</span>}
      {canRetry && (
        <>
          <button
            type="button"
            className="kg-btn kg-btn-sm"
            disabled={disabled}
            onClick={() => onRetry(instruction.id)}
          >
            {retryLabel}
          </button>
          {isCoolingDown && (
            <button
              type="button"
              className="kg-btn kg-btn-sm"
              disabled={disabled}
              onClick={() => onRetry(instruction.id, { force: true })}
            >
              Force retry
            </button>
          )}
        </>
      )}
      {isUncertain && (
        <ConfirmButton
          label="Resend (may duplicate)"
          confirmLabel="Confirm resend"
          className="kg-btn kg-btn-sm"
          disabled={disabled}
          title="Delivery outcome is uncertain; resending may deliver a duplicate message."
          onConfirm={() => onRetry(instruction.id, { confirmDuplicate: true })}
        />
      )}
      {canAcknowledge && (
        <button
          type="button"
          className="kg-btn kg-btn-sm"
          disabled={disabled}
          onClick={() => onAcknowledge(instruction.id)}
        >
          Mark acknowledged
        </button>
      )}
    </>
  );
}
