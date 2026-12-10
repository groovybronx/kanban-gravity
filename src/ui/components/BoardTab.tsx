import { useMemo, useState, type DragEvent } from "react";
import { sortColumns } from "../../shared/defaults.js";
import { getActiveTasks } from "../../shared/notifications.js";
import type { Board, Card } from "../../shared/types.js";
import type { TaskFilterState } from "../hooks/useTaskFilters.js";
import { latestRunByTask, STAGE_COLORS } from "../theme.js";
import { CardItem } from "./CardItem.js";
import { Play, Terminal } from "lucide-react";
import { TaskFilterBar } from "./TaskFilterBar.js";

export { latestRunByTask };

export interface BoardTabProps {
  board: Board;
  filters: TaskFilterState;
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
  filters,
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

  const runsByTask = useMemo(() => latestRunByTask(board), [board]);
  const boardTasks = getActiveTasks(board);
  const visibleTasks = filters.filterTasks(boardTasks, runsByTask);

  const sortedColumns = useMemo(
    () => sortColumns(board.columns),
    [board.columns],
  );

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
        <span className="kg-section-meta">
          {visibleTasks.length}/{boardTasks.length} tasks ·{" "}
          {sortedColumns.length} columns
        </span>
      </div>

      <TaskFilterBar filters={filters} />

      <div className="kg-lanes">
        {sortedColumns.map((col, colIdx) => {
          const cards = visibleTasks
            .filter((c) => c.columnId === col.id)
            .sort((a, b) => a.order - b.order);
          const token = STAGE_COLORS[col.color];
          const columnTotalCount = boardTasks.filter(
            (c) => c.columnId === col.id,
          ).length;
          const overWip =
            col.wipLimit !== null && columnTotalCount > col.wipLimit;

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
                    {columnTotalCount}
                    {col.wipLimit !== null ? `/${col.wipLimit}` : ""}
                  </span>
                  <button
                    type="button"
                    className="kg-btn kg-btn-sm kg-btn-icon"
                    title={`Add task to ${col.title}`}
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
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                      minWidth: 0,
                    }}
                  >
                    {col.action.kind === "shell_command" ? (
                      <Terminal
                        size={12}
                        strokeWidth={1.75}
                        className="kg-icon"
                      />
                    ) : (
                      <Play size={12} strokeWidth={1.75} className="kg-icon" />
                    )}
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {col.action.label}
                    </span>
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
                      latestRun={runsByTask.get(card.id) ?? null}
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
                  <div className="kg-drop-placeholder">
                    {boardTasks.length > 0 && visibleTasks.length === 0
                      ? "No tasks match filters"
                      : "Drop card here"}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
