import type { ColumnAction } from "../../shared/types.js";
import { getActionBtnStyle, type StagePalette } from "../theme.js";
import { Play, Terminal } from "lucide-react";

export interface StageActionButtonProps {
  action: ColumnAction;
  colorToken: StagePalette;
  isBusy: boolean;
  onClick: () => void;
}

export function StageActionButton({
  action,
  colorToken,
  isBusy,
  onClick,
}: StageActionButtonProps) {
  return (
    <button
      type="button"
      disabled={isBusy}
      className="kg-action-btn"
      style={getActionBtnStyle(colorToken)}
      onClick={onClick}
    >
      <span>
        {isBusy ? (
          "…"
        ) : action.kind === "shell_command" ? (
          <Terminal size={12} strokeWidth={1.75} className="kg-icon" />
        ) : (
          <Play size={12} strokeWidth={1.75} className="kg-icon" />
        )}
      </span>
      <span>{isBusy ? "Running..." : action.label}</span>
    </button>
  );
}
