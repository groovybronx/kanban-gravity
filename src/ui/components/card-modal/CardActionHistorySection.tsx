import type { ActionRun } from "../../../shared/types.js";
import { formatRelativeTime } from "../../theme.js";

interface CardActionHistorySectionProps {
  cardRuns: ActionRun[];
}

export function CardActionHistorySection({
  cardRuns,
}: CardActionHistorySectionProps) {
  return (
    <div className="kg-section">
      <span className="kg-label">Action history ({cardRuns.length})</span>
      {cardRuns.length === 0 ? (
        <span className="kg-section-meta">
          No actions executed on this card yet.
        </span>
      ) : (
        cardRuns.slice(0, 6).map((run) => (
          <div key={run.id} className="kg-glass" style={{ padding: 9 }}>
            <div className="kg-section-head">
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                {run.columnTitle} · {run.actionLabel}
              </span>
              <span className="kg-section-meta">
                {formatRelativeTime(run.executedAt)}
              </span>
            </div>
            <div className="kg-section-meta" style={{ marginTop: 3 }}>
              {run.summary}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
