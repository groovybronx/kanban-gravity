import type { PendingInstruction } from "../../shared/types.js";

export interface InstructionRetryActionsProps {
  instruction: PendingInstruction;
  isCoolingDown: boolean;
  disabled: boolean;
  retryLabel?: string;
  onRetry: (instructionId: string, options?: { force?: boolean }) => void;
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
  const canAcknowledge =
    onAcknowledge !== undefined &&
    (instruction.status === "queued" || instruction.status === "delivered");

  if (!canRetry && !canAcknowledge) {
    return null;
  }

  return (
    <>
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
