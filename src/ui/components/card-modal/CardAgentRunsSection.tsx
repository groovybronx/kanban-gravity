import { useMemo, useState } from "react";
import type { Board, Card } from "../../../shared/types.js";
import type { RequestRunChangesInput } from "../../hooks/useKanbanApp.js";
import { AGENT_RUN_BADGE, formatRelativeTime } from "../../theme.js";
import { GitBranch } from "lucide-react";

interface CardAgentRunsSectionProps {
  board: Board;
  card: Card;
  isMutating: boolean;
  onApproveAgentRun: (runId: string) => Promise<unknown>;
  onRequestAgentRunChanges: (input: RequestRunChangesInput) => Promise<unknown>;
  onOpenLinkedFile: (filePath: string) => void;
}

export function CardAgentRunsSection({
  board,
  card,
  isMutating,
  onApproveAgentRun,
  onRequestAgentRunChanges,
  onOpenLinkedFile,
}: CardAgentRunsSectionProps) {
  const [changesRunId, setChangesRunId] = useState<string | null>(null);
  const [changesFeedback, setChangesFeedback] = useState("");

  const agentRuns = useMemo(
    () =>
      board.agentRuns
        .filter((run) => run.taskId === card.id)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    [board.agentRuns, card.id],
  );

  if (agentRuns.length === 0) {
    return null;
  }

  const handleSubmitChanges = async (
    runId: string,
    conversationId: string | null,
  ) => {
    const feedback = changesFeedback.trim();
    if (!feedback) return;
    const res = await onRequestAgentRunChanges({
      runId,
      taskId: card.id,
      conversationId,
      feedback,
    });
    if (res) {
      setChangesRunId(null);
      setChangesFeedback("");
    }
  };

  return (
    <div className="kg-section">
      <div className="kg-section-head">
        <span className="kg-label">
          Agent execution runs ({agentRuns.length})
        </span>
        <span className="kg-section-meta">
          Approving a run does not auto-complete the task
        </span>
      </div>
      {agentRuns.length === 0 ? (
        <span className="kg-section-meta">
          No agent runs recorded for this task yet.
        </span>
      ) : (
        <div className="kg-list">
          {agentRuns.map((run) => {
            const badge = AGENT_RUN_BADGE[run.status];
            const isRequestingChanges = changesRunId === run.id;
            return (
              <div key={run.id} className="kg-glass kg-run-card">
                <div className="kg-card-top">
                  <div className="kg-card-badges">
                    <span className={`chip ${badge.chipClass}`}>
                      {badge.label}
                    </span>
                    <span className="chip chip-mono chip-slate">{run.id}</span>
                    {run.gitBranch && (
                      <span className="chip chip-cyan chip-mono">
                        <GitBranch
                          size={12}
                          strokeWidth={1.75}
                          className="kg-icon"
                        />{" "}
                        {run.gitBranch}
                      </span>
                    )}
                    {run.gitCommitSha && (
                      <span className="chip chip-slate chip-mono">
                        {run.gitCommitSha.slice(0, 7)}
                      </span>
                    )}
                    <span className="kg-section-meta">
                      Started {formatRelativeTime(run.startedAt)}
                      {run.completedAt
                        ? ` · Finished ${formatRelativeTime(run.completedAt)}`
                        : ""}
                    </span>
                  </div>
                  {run.status === "awaiting_review" && (
                    <div className="kg-card-moves">
                      {board.messages.some((m) =>
                        m.content.includes(
                          `[Changes requested on run ${run.id}]`,
                        ),
                      ) && (
                        <span className="chip chip-amber">
                          Changes requested
                        </span>
                      )}
                      <button
                        type="button"
                        className="kg-btn kg-btn-primary kg-btn-sm"
                        disabled={isMutating}
                        onClick={() => void onApproveAgentRun(run.id)}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="kg-btn kg-btn-sm"
                        disabled={isMutating}
                        onClick={() => {
                          if (isRequestingChanges) {
                            setChangesRunId(null);
                            setChangesFeedback("");
                          } else {
                            setChangesRunId(run.id);
                            setChangesFeedback("");
                          }
                        }}
                      >
                        {isRequestingChanges ? "Cancel" : "Request changes"}
                      </button>
                    </div>
                  )}
                </div>
                {run.summary && <p className="kg-run-summary">{run.summary}</p>}
                {run.result && (
                  <div className="kg-section-meta">
                    <strong>Result:</strong> {run.result}
                  </div>
                )}
                {run.blockerReason && (
                  <div className="kg-inline-error">
                    <strong>Blocker:</strong> {run.blockerReason}
                  </div>
                )}
                {run.error && (
                  <div className="kg-inline-error">
                    <strong>Error:</strong> {run.error}
                  </div>
                )}
                {run.touchedFiles.length > 0 && (
                  <div className="kg-card-badges" style={{ marginTop: 6 }}>
                    {run.touchedFiles.map((filePath) => (
                      <button
                        key={filePath}
                        type="button"
                        className="kg-link-btn"
                        onClick={() => onOpenLinkedFile(filePath)}
                      >
                        {filePath}
                      </button>
                    ))}
                  </div>
                )}
                {isRequestingChanges && (
                  <div className="kg-convert-form" style={{ marginTop: 8 }}>
                    <textarea
                      className="kg-textarea"
                      rows={2}
                      value={changesFeedback}
                      onChange={(e) => setChangesFeedback(e.target.value)}
                      placeholder="Describe the changes needed…"
                    />
                    <button
                      type="button"
                      className="kg-btn kg-btn-primary kg-btn-sm"
                      disabled={isMutating || !changesFeedback.trim()}
                      onClick={() =>
                        void handleSubmitChanges(run.id, run.conversationId)
                      }
                    >
                      Send change request
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
