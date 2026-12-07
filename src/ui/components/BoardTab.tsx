import { useMemo, useState, type DragEvent } from "react";
import type {
  AgentRun,
  Board,
  Card,
  CardPriority,
} from "../../shared/types.js";
import { STAGE_COLORS } from "../theme.js";
import { CardItem } from "./CardItem.js";

/** Returns the most recently started agent run for each task id. */
export function latestRunByTask(board: Board): Map<string, AgentRun> {
  const latest = new Map<string, AgentRun>();
  for (const run of board.agentRuns) {
    const current = latest.get(run.taskId);
    if (!current || run.startedAt > current.startedAt) {
      latest.set(run.taskId, run);
    }
  }
  return latest;
}

function matchesQuery(card: Card, query: string): boolean {
  if (!query) return true;
  const haystack = [card.id, card.title, card.description, ...card.tags]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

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
  const [query, setQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<CardPriority | "all">(
    "all",
  );
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [activeRunsOnly, setActiveRunsOnly] = useState(false);

  const runsByTask = useMemo(() => latestRunByTask(board), [board]);
  const normalizedQuery = query.trim().toLowerCase();
  const boardTasks = board.cards.filter(
    (c) => c.type === "task" && c.archivedAt === null,
  );
  const visibleTasks = boardTasks.filter((c) => {
    if (!matchesQuery(c, normalizedQuery)) return false;
    if (priorityFilter !== "all" && c.priority !== priorityFilter) return false;
    if (blockedOnly && !c.blocked) return false;
    if (activeRunsOnly) {
      const status = runsByTask.get(c.id)?.status;
      if (status !== "running" && status !== "awaiting_review") return false;
    }
    return true;
  });
  const hasFilters =
    normalizedQuery !== "" ||
    priorityFilter !== "all" ||
    blockedOnly ||
    activeRunsOnly;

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
        <span className="kg-section-meta">
          {visibleTasks.length}/{boardTasks.length} tasks ·{" "}
          {sortedColumns.length} columns
        </span>
      </div>

      <div className="kg-filter-bar">
        <input
          className="kg-input"
          type="search"
          aria-label="Search tasks"
          placeholder="Search tasks by id, title, tag…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="kg-form-select"
          aria-label="Filter by priority"
          value={priorityFilter}
          onChange={(e) =>
            setPriorityFilter(e.target.value as CardPriority | "all")
          }
        >
          <option value="all">All priorities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <label className="kg-check">
          <input
            type="checkbox"
            checked={blockedOnly}
            onChange={(e) => setBlockedOnly(e.target.checked)}
          />
          <span>Blocked</span>
        </label>
        <label className="kg-check">
          <input
            type="checkbox"
            checked={activeRunsOnly}
            onChange={(e) => setActiveRunsOnly(e.target.checked)}
          />
          <span>Active agent run</span>
        </label>
        {hasFilters && (
          <button
            type="button"
            className="kg-btn kg-btn-sm"
            onClick={() => {
              setQuery("");
              setPriorityFilter("all");
              setBlockedOnly(false);
              setActiveRunsOnly(false);
            }}
          >
            Clear
          </button>
        )}
      </div>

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
