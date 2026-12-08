import type { CSSProperties, DragEvent } from "react";
import type { AgentRun, Card, Column } from "../../shared/types.js";
import { PRIORITY_TOKENS, STAGE_COLORS } from "../theme.js";

const RUN_STATUS_BADGES: Record<
  AgentRun["status"],
  { label: string; chipClass: string }
> = {
  queued: { label: "Run queued", chipClass: "chip-slate" },
  running: { label: "Agent running", chipClass: "chip-blue" },
  awaiting_review: { label: "Awaiting review", chipClass: "chip-violet" },
  approved: { label: "Run approved", chipClass: "chip-emerald" },
  failed: { label: "Run failed", chipClass: "chip-amber" },
  blocked: { label: "Run blocked", chipClass: "chip-amber" },
};

export interface CardItemProps {
  card: Card;
  column: Column;
  latestRun?: AgentRun | null;
  showStageChip: boolean;
  canMovePrev: boolean;
  canMoveNext: boolean;
  isBusy: boolean;
  onSelect: (cardId: string) => void;
  onMoveDirection: (cardId: string, direction: -1 | 1) => void;
  onRunAction: (card: Card) => void;
  onDragStart?: (e: DragEvent<HTMLElement>, cardId: string) => void;
}

export function CardItem({
  card,
  column,
  latestRun = null,
  showStageChip,
  canMovePrev,
  canMoveNext,
  isBusy,
  onSelect,
  onMoveDirection,
  onRunAction,
  onDragStart,
}: CardItemProps) {
  const colorToken = STAGE_COLORS[column.color];
  const prioToken = PRIORITY_TOKENS[card.priority];
  const doneChecks = card.checklist.filter((item) => item.done).length;
  const totalChecks = card.checklist.length;

  const cardStyle = {
    "--accent-color": colorToken.hex,
    "--accent-glow": colorToken.glow,
  } as CSSProperties;

  const actionBtnStyle = {
    "--btn-bg": colorToken.btnBg,
    "--btn-border": colorToken.btnBorder,
    "--btn-text": colorToken.btnText,
    "--btn-glow": colorToken.glow,
  } as CSSProperties;

  return (
    <article
      draggable={Boolean(onDragStart)}
      onDragStart={onDragStart ? (e) => onDragStart(e, card.id) : undefined}
      className="kg-card kg-card-tinted"
      style={cardStyle}
      onClick={() => onSelect(card.id)}
    >
      <div className="kg-card-top">
        <div className="kg-card-badges">
          <span className={`chip chip-mono ${colorToken.chipClass}`}>
            {card.id}
          </span>
          {showStageChip && (
            <span className={`chip ${colorToken.chipClass}`}>
              {column.title}
            </span>
          )}
          <span className={`chip ${prioToken.chipClass}`}>
            {prioToken.label}
          </span>
          {card.blocked && (
            <span
              className="chip chip-amber"
              title={card.blockerReason ?? "Blocked"}
            >
              ⛔ Blocked
            </span>
          )}
          {latestRun && (
            <span
              className={`chip ${RUN_STATUS_BADGES[latestRun.status].chipClass}`}
              title={latestRun.summary || latestRun.status}
            >
              🤖 {RUN_STATUS_BADGES[latestRun.status].label}
            </span>
          )}
        </div>

        <div className="kg-card-moves" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            disabled={!canMovePrev}
            title="Move to previous stage"
            className="kg-btn kg-btn-sm kg-btn-icon"
            onClick={() => onMoveDirection(card.id, -1)}
          >
            ←
          </button>
          <button
            type="button"
            disabled={!canMoveNext}
            title="Move to next stage"
            className="kg-btn kg-btn-sm kg-btn-icon"
            onClick={() => onMoveDirection(card.id, 1)}
          >
            →
          </button>
        </div>
      </div>

      <div>
        <h3 className="kg-card-title">{card.title}</h3>
        {card.description.trim().length > 0 && (
          <p className="kg-card-desc">{card.description}</p>
        )}
      </div>

      <div className="kg-card-footer" onClick={(e) => e.stopPropagation()}>
        <div className="kg-card-badges">
          {totalChecks > 0 && (
            <span className="chip chip-slate chip-mono">
              ☑ {doneChecks}/{totalChecks}
            </span>
          )}
          {card.linkedFiles.length > 0 && (
            <span className="chip chip-cyan chip-mono">
              📄 {card.linkedFiles.length}
            </span>
          )}
          {card.tags.slice(0, 2).map((tag) => (
            <span key={tag} className="chip chip-slate">
              #{tag}
            </span>
          ))}
        </div>

        {column.action && (
          <button
            type="button"
            disabled={isBusy}
            className="kg-action-btn"
            style={actionBtnStyle}
            onClick={() => onRunAction(card)}
          >
            <span>
              {isBusy
                ? "…"
                : column.action.kind === "shell_command"
                  ? "⌘"
                  : "▶"}
            </span>
            <span>{isBusy ? "Running..." : column.action.label}</span>
          </button>
        )}
      </div>
    </article>
  );
}
