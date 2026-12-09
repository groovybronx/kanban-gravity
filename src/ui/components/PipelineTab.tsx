import { useMemo } from "react";
import { sortColumns } from "../../shared/defaults.js";
import type { Board, Card, CardType } from "../../shared/types.js";
import type { TaskFilterState } from "../hooks/useTaskFilters.js";
import { latestRunByTask, STAGE_COLORS } from "../theme.js";
import { CardItem } from "./CardItem.js";
import { TaskFilterBar } from "./TaskFilterBar.js";

export interface PipelineTabProps {
  board: Board;
  filters: TaskFilterState;
  busyCardId: string | null;
  onSelectCard: (cardId: string) => void;
  onMoveDirection: (cardId: string, direction: -1 | 1) => void;
  onRunAction: (card: Card) => void;
  onConfigureStageAction: (columnId: string) => void;
  onOpenNewCard: (columnId?: string, type?: CardType) => void;
}

export function PipelineTab({
  board,
  filters,
  busyCardId,
  onSelectCard,
  onMoveDirection,
  onRunAction,
  onConfigureStageAction,
  onOpenNewCard,
}: PipelineTabProps) {
  const runsByTask = useMemo(() => latestRunByTask(board), [board]);
  const sortedColumns = sortColumns(board.columns);
  const tasks = board.cards.filter(
    (card) => card.type === "task" && card.archivedAt === null,
  );
  const countByCol = new Map<string, number>();
  for (const col of sortedColumns) {
    countByCol.set(
      col.id,
      tasks.filter((card) => card.columnId === col.id).length,
    );
  }
  const maxCount = Math.max(1, ...Array.from(countByCol.values()));

  const activeCol =
    filters.stageFilter === "all"
      ? null
      : (sortedColumns.find((c) => c.id === filters.stageFilter) ?? null);

  const filteredCards = filters
    .filterTasks(tasks, runsByTask, { applyStageFilter: true })
    .sort((a, b) => {
      const colA = sortedColumns.findIndex((c) => c.id === a.columnId);
      const colB = sortedColumns.findIndex((c) => c.id === b.columnId);
      if (colA !== colB) return colA - colB;
      return a.order - b.order;
    });

  return (
    <>
      <section className="kg-section">
        <div className="kg-section-head">
          <h2 className="kg-section-title">Pipeline flow</h2>
          <span className="kg-section-meta">
            {tasks.length} tasks · {sortedColumns.length} stages
          </span>
        </div>

        <TaskFilterBar filters={filters} />

        <div className="kg-telemetry">
          <div className="kg-telemetry-bars">
            {sortedColumns.map((col) => {
              const count = countByCol.get(col.id) ?? 0;
              const heightPct =
                count === 0
                  ? 12
                  : Math.max(24, Math.round((count / maxCount) * 100));
              const token = STAGE_COLORS[col.color];
              const isSelected = filters.stageFilter === col.id;

              return (
                <button
                  key={col.id}
                  type="button"
                  className={`kg-bar-btn ${isSelected ? "selected" : ""}`}
                  onClick={() =>
                    filters.setStageFilter(isSelected ? "all" : col.id)
                  }
                >
                  <div className="kg-bar-track">
                    <div
                      className="kg-bar-fill"
                      style={{
                        height: `${heightPct}%`,
                        opacity: count === 0 ? 0.2 : isSelected ? 1 : 0.82,
                        background: `linear-gradient(to top, ${token.barStart}, ${token.barEnd})`,
                        boxShadow:
                          count > 0 ? `0 0 12px ${token.glow}` : "none",
                        outline: isSelected
                          ? "1px solid rgba(255,255,255,0.65)"
                          : "none",
                      }}
                    />
                  </div>
                  <span className="kg-bar-count">{count}</span>
                  <span className="kg-bar-label">{col.title}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {activeCol && activeCol.action && (
        <section className="kg-callout">
          <div className="kg-callout-top">
            <span className="kg-callout-kicker">
              STAGE ACTION · {activeCol.title}
            </span>
            <span className="kg-section-meta">
              {activeCol.action.kind === "shell_command"
                ? "Shell MCP"
                : "Agent Prompt"}
            </span>
          </div>
          <div className="kg-callout-body">
            <p className="kg-callout-text">
              {activeCol.action.kind === "shell_command"
                ? `$ ${activeCol.action.command}`
                : activeCol.action.promptTemplate}
            </p>
            <button
              type="button"
              className="kg-link-btn"
              onClick={() => onConfigureStageAction(activeCol.id)}
            >
              Configure
            </button>
          </div>
        </section>
      )}

      <section className="kg-section">
        <div className="kg-section-head">
          <h2 className="kg-section-title">
            {activeCol ? `Stage: ${activeCol.title}` : "All active cards"}
          </h2>
          <span className="kg-section-meta">{filteredCards.length} shown</span>
        </div>

        <div className="kg-filter-row">
          <button
            type="button"
            className={`kg-filter-pill ${filters.stageFilter === "all" ? "active" : ""}`}
            onClick={() => filters.setStageFilter("all")}
          >
            All ({tasks.length})
          </button>
          {sortedColumns.map((col) => {
            const count = countByCol.get(col.id) ?? 0;
            return (
              <button
                key={col.id}
                type="button"
                className={`kg-filter-pill ${filters.stageFilter === col.id ? "active" : ""}`}
                onClick={() => filters.setStageFilter(col.id)}
              >
                {col.title} ({count})
              </button>
            );
          })}
        </div>

        {filteredCards.length > 0 ? (
          <div className="kg-section">
            {filteredCards.map((card) => {
              const colIdx = sortedColumns.findIndex(
                (c) => c.id === card.columnId,
              );
              const column = sortedColumns[colIdx];
              if (!column) return null;
              const latestRun = runsByTask.get(card.id) ?? null;
              return (
                <CardItem
                  key={card.id}
                  card={card}
                  column={column}
                  latestRun={latestRun}
                  showStageChip={filters.stageFilter === "all"}
                  canMovePrev={colIdx > 0}
                  canMoveNext={colIdx < sortedColumns.length - 1}
                  isBusy={busyCardId === card.id}
                  onSelect={onSelectCard}
                  onMoveDirection={onMoveDirection}
                  onRunAction={onRunAction}
                />
              );
            })}
          </div>
        ) : (
          <div className="kg-glass kg-center-state">
            <span>No tasks in this stage yet.</span>
            <button
              type="button"
              className="kg-btn kg-btn-primary"
              onClick={() => onOpenNewCard(activeCol?.id, "task")}
            >
              + Add task here
            </button>
          </div>
        )}
      </section>
    </>
  );
}
