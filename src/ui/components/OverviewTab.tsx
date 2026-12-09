import {
  getActiveBlockedRuns,
  getActiveBlockedTasks,
} from "../../shared/notifications.js";
import type {
  ActivityEvent,
  AgentRun,
  Board,
  TaskStatus,
} from "../../shared/types.js";
import { formatRelativeTime } from "../theme.js";

export interface OverviewTabProps {
  board: Board;
  onSelectCard: (cardId: string) => void;
  onOpenBoard: () => void;
  onOpenIdeas: () => void;
  onApproveRun?: (runId: string) => void;
  onFailRun?: (runId: string, reason?: string) => void;
}

const TASK_STATUS_ORDER: ReadonlyArray<{
  status: TaskStatus;
  label: string;
  chipClass: string;
}> = [
  { status: "todo", label: "To do", chipClass: "chip-slate" },
  { status: "preparing", label: "Preparing", chipClass: "chip-teal" },
  { status: "in_progress", label: "In progress", chipClass: "chip-blue" },
  { status: "review", label: "Review", chipClass: "chip-violet" },
  { status: "done", label: "Done", chipClass: "chip-emerald" },
];

const ACTIVE_RUN_STATUSES: ReadonlyArray<AgentRun["status"]> = [
  "queued",
  "running",
  "awaiting_review",
];

const RUN_STATUS_LABELS: Record<AgentRun["status"], string> = {
  queued: "Queued",
  running: "Running",
  awaiting_review: "Awaiting review",
  approved: "Approved",
  failed: "Failed",
  blocked: "Blocked",
};

function describeEvent(event: ActivityEvent): string {
  const title = event.payload["title"];
  const suffix = typeof title === "string" && title ? ` · ${title}` : "";
  const target = event.cardId ? ` ${event.cardId}` : "";
  return `${event.eventType}${target}${suffix}`;
}

const STALE_RUN_AGE_MS = 30 * 60 * 1000;

function isStaleRun(run: AgentRun): boolean {
  if (run.status !== "queued" && run.status !== "running") {
    return false;
  }
  const startedMs = Date.parse(run.startedAt);
  if (Number.isNaN(startedMs)) {
    return false;
  }
  return Date.now() - startedMs > STALE_RUN_AGE_MS;
}

export function OverviewTab({
  board,
  onSelectCard,
  onOpenBoard,
  onOpenIdeas,
  onApproveRun,
  onFailRun,
}: OverviewTabProps) {
  const tasks = board.cards.filter(
    (c) => c.type === "task" && c.archivedAt === null,
  );
  const doneCount = tasks.filter((c) => c.taskStatus === "done").length;
  const progressPct =
    tasks.length === 0 ? 0 : Math.round((doneCount / tasks.length) * 100);

  const blockedTasks = getActiveBlockedTasks(board);
  const activeRuns = board.agentRuns
    .filter((r) => ACTIVE_RUN_STATUSES.includes(r.status))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const activeRunTaskIds = new Set(activeRuns.map((r) => r.taskId));
  const inProgressWithoutRun = tasks.filter(
    (c) => c.taskStatus === "in_progress" && !activeRunTaskIds.has(c.id),
  );
  const blockedRuns = getActiveBlockedRuns(board);

  const recentNotes = board.cards
    .filter((c) => c.type === "note" && c.archivedAt === null)
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    })
    .slice(0, 5);
  const openIdeas = board.cards.filter(
    (c) =>
      c.type === "idea" &&
      c.archivedAt === null &&
      (c.ideaStatus === "inbox" || c.ideaStatus === "exploring"),
  ).length;

  const recentEvents = [...board.activityEvents]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 8);

  return (
    <section className="kg-section">
      <div className="kg-section-head">
        <h2 className="kg-section-title">Project overview</h2>
        <span className="kg-section-meta">
          {tasks.length} tasks · {openIdeas} open ideas
        </span>
      </div>

      <div className="kg-glass kg-overview-panel">
        <div className="kg-overview-progress-head">
          <strong>Progress</strong>
          <span className="chip chip-emerald chip-mono">
            {doneCount}/{tasks.length} done · {progressPct}%
          </span>
        </div>
        <div
          className="kg-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPct}
        >
          <div
            className="kg-progress-bar"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="kg-card-badges">
          {TASK_STATUS_ORDER.map(({ status, label, chipClass }) => (
            <span key={status} className={`chip ${chipClass}`}>
              {label} {tasks.filter((c) => c.taskStatus === status).length}
            </span>
          ))}
        </div>
        <div className="kg-card-badges">
          <button type="button" className="kg-link-btn" onClick={onOpenBoard}>
            Open board →
          </button>
          <button type="button" className="kg-link-btn" onClick={onOpenIdeas}>
            Open ideas & notes →
          </button>
        </div>
      </div>

      <div className="kg-overview-grid">
        <div className="kg-glass kg-overview-panel">
          <strong>
            Active agent runs ({activeRuns.length}
            {inProgressWithoutRun.length > 0
              ? ` · ${inProgressWithoutRun.length} untracked`
              : ""}
            )
          </strong>
          {activeRuns.length === 0 && inProgressWithoutRun.length === 0 ? (
            <p className="kg-muted">No agent run in progress.</p>
          ) : (
            <ul className="kg-list">
              {activeRuns.map((run) => {
                const taskExists = board.cards.some((c) => c.id === run.taskId);
                const stale = isStaleRun(run);
                return (
                  <li key={run.id} className="kg-list-row">
                    <button
                      type="button"
                      className="kg-list-item"
                      disabled={!taskExists}
                      onClick={() => taskExists && onSelectCard(run.taskId)}
                    >
                      <span className="chip chip-blue chip-mono">
                        {run.taskId}
                      </span>
                      <span>{RUN_STATUS_LABELS[run.status]}</span>
                      {stale && <span className="chip chip-amber">Stale</span>}
                      <span className="kg-muted">
                        {run.summary || formatRelativeTime(run.startedAt)}
                      </span>
                    </button>
                    {(onApproveRun || onFailRun) && (
                      <div className="kg-card-moves">
                        {run.status === "awaiting_review" && onApproveRun && (
                          <button
                            type="button"
                            className="kg-btn kg-btn-xs"
                            onClick={() => onApproveRun(run.id)}
                          >
                            Approve
                          </button>
                        )}
                        {onFailRun && (
                          <button
                            type="button"
                            className="kg-btn kg-btn-xs kg-btn-ghost"
                            onClick={() =>
                              onFailRun(
                                run.id,
                                stale
                                  ? "Closed stale run from Overview"
                                  : "Cancelled from Overview",
                              )
                            }
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
              {inProgressWithoutRun.map((card) => (
                <li key={`untracked-${card.id}`}>
                  <button
                    type="button"
                    className="kg-list-item"
                    onClick={() => onSelectCard(card.id)}
                  >
                    <span className="chip chip-blue chip-mono">{card.id}</span>
                    <span className="chip chip-amber">No active run</span>
                    <span className="kg-muted">{card.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="kg-glass kg-overview-panel">
          <strong>Blockers ({blockedTasks.length + blockedRuns.length})</strong>
          {blockedTasks.length + blockedRuns.length === 0 ? (
            <p className="kg-muted">Nothing is blocked.</p>
          ) : (
            <ul className="kg-list">
              {blockedTasks.map((card) => (
                <li key={card.id}>
                  <button
                    type="button"
                    className="kg-list-item"
                    onClick={() => onSelectCard(card.id)}
                  >
                    <span className="chip chip-amber chip-mono">{card.id}</span>
                    <span>{card.title}</span>
                    <span className="kg-muted">
                      {card.blockerReason ?? "No reason given"}
                    </span>
                  </button>
                </li>
              ))}
              {blockedRuns.map((run) => {
                const taskExists = board.cards.some((c) => c.id === run.taskId);
                return (
                  <li key={run.id}>
                    <button
                      type="button"
                      className="kg-list-item"
                      disabled={!taskExists}
                      onClick={() => taskExists && onSelectCard(run.taskId)}
                    >
                      <span className="chip chip-amber chip-mono">
                        {run.taskId}
                      </span>
                      <span>Agent run blocked</span>
                      <span className="kg-muted">
                        {run.blockerReason ?? "No reason given"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="kg-glass kg-overview-panel">
          <strong>Recent notes ({recentNotes.length})</strong>
          {recentNotes.length === 0 ? (
            <p className="kg-muted">No notes yet.</p>
          ) : (
            <ul className="kg-list">
              {recentNotes.map((note) => (
                <li key={note.id}>
                  <button
                    type="button"
                    className="kg-list-item"
                    onClick={() => onSelectCard(note.id)}
                  >
                    <span className="chip chip-cyan chip-mono">{note.id}</span>
                    <span>
                      {note.pinned ? "📌 " : ""}
                      {note.title}
                    </span>
                    <span className="kg-muted">
                      {formatRelativeTime(note.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="kg-glass kg-overview-panel">
          <strong>Recent activity ({recentEvents.length})</strong>
          {recentEvents.length === 0 ? (
            <p className="kg-muted">No activity recorded yet.</p>
          ) : (
            <ul className="kg-list">
              {recentEvents.map((event) => (
                <li key={event.id} className="kg-list-row">
                  <span>{describeEvent(event)}</span>
                  <span className="kg-muted">
                    {event.actor} · {formatRelativeTime(event.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
