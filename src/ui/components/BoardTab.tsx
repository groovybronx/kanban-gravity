import { useState, type DragEvent } from "react";
import type { Board, Card } from "../../shared/types.js";
import { STAGE_COLORS } from "../theme.js";
import { CardItem } from "./CardItem.js";

export interface BoardTabProps {
  board: Board;
  busyCardId: string | null;
  onSelectCard: (cardId: string) => void;
  onMoveDirection: (cardId: string, direction: -1 | 1) => void;
  onMoveToColumn: (cardId: string, targetColumnId: string) => void;
  onRunAction: (card: Card) => void;
  onConfigureStageAction: (columnId: string) => void;
  onOpenNewCard: (columnId: string) => void;
}

export function BoardTab({
  board,
  busyCardId,
  onSelectCard,
  onMoveDirection,
  onMoveToColumn,
  onRunAction,
  onConfigureStageAction,
  onOpenNewCard,
}: BoardTabProps) {
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [dropColumnId, setDropColumnId] = useState<string | null>(null);

  const sortedColumns = [...board.columns].sort((a, b) => a.order - b.order);

  const handleDragStart = (e: DragEvent<HTMLElement>, cardId: string) => {
    setDraggedCardId(cardId);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", cardId);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>, columnId: string) => {
    e.preventDefault();
    if (dropColumnId !== columnId) {
      setDropColumnId(columnId);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>, columnId: string) => {
    e.preventDefault();
    const cardId = draggedCardId ?? e.dataTransfer.getData("text/plain");
    setDraggedCardId(null);
    setDropColumnId(null);
    if (cardId) {
      onMoveToColumn(cardId, columnId);
    }
  };

  return (
    <section className="kg-section">
      <div className="kg-section-head">
        <span className="kg-section-meta">
          Drag cards across columns or use ← / → on any card
        </span>
        <span className="kg-section-meta">{sortedColumns.length} columns</span>
      </div>

      <div className="kg-lanes">
        {sortedColumns.map((col, colIdx) => {
          const cards = board.cards
            .filter((c) => c.columnId === col.id)
            .sort((a, b) => a.order - b.order);
          const token = STAGE_COLORS[col.color];
          const overWip = col.wipLimit !== null && cards.length > col.wipLimit;

          return (
            <div
              key={col.id}
              className={`kg-lane ${dropColumnId === col.id ? "drop-active" : ""}`}
              onDragOver={(e) => handleDragOver(e, col.id)}
              onDragLeave={(e) => {
                const related = e.relatedTarget;
                if (
                  !(related instanceof Node) ||
                  !e.currentTarget.contains(related)
                ) {
                  setDropColumnId(null);
                }
              }}
              onDrop={(e) => handleDrop(e, col.id)}
            >
              <div className="kg-lane-head">
                <div className="kg-lane-title-wrap">
                  <span
                    className="kg-dot"
                    style={{
                      background: token.hex,
                      boxShadow: `0 0 8px ${token.hex}`,
                    }}
                  />
                  <span className="kg-lane-title">{col.title}</span>
                </div>

                <div className="kg-card-badges">
                  <span
                    className={`chip chip-mono ${overWip ? "chip-amber" : "chip-slate"}`}
                    title={overWip ? "WIP limit exceeded" : "Cards in column"}
                  >
                    {cards.length}
                    {col.wipLimit !== null ? `/${col.wipLimit}` : ""}
                  </span>
                  <button
                    type="button"
                    className="kg-btn kg-btn-sm kg-btn-icon"
                    title={`Add idea to ${col.title}`}
                    onClick={() => onOpenNewCard(col.id)}
                  >
                    +
                  </button>
                </div>
              </div>

              {col.action && (
                <div className="kg-lane-action">
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {col.action.kind === "shell_command" ? "⌘" : "▶"}{" "}
                    {col.action.label}
                  </span>
                  <button
                    type="button"
                    className="kg-link-btn"
                    onClick={() => onConfigureStageAction(col.id)}
                  >
                    edit
                  </button>
                </div>
              )}

              <div className="kg-lane-cards">
                {cards.length > 0 ? (
                  cards.map((card) => (
                    <CardItem
                      key={card.id}
                      card={card}
                      column={col}
                      showStageChip={false}
                      canMovePrev={colIdx > 0}
                      canMoveNext={colIdx < sortedColumns.length - 1}
                      isBusy={busyCardId === card.id}
                      onSelect={onSelectCard}
                      onMoveDirection={onMoveDirection}
                      onRunAction={onRunAction}
                      onDragStart={handleDragStart}
                    />
                  ))
                ) : (
                  <div className="kg-drop-placeholder">Drop card here</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
