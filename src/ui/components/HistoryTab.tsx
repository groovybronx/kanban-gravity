import type { CSSProperties } from "react";
import type { Board } from "../../shared/types.js";
import { formatRelativeTime, STAGE_COLORS } from "../theme.js";

export interface HistoryTabProps {
  board: Board;
  onSelectCard: (cardId: string) => void;
}

export function HistoryTab({ board, onSelectCard }: HistoryTabProps) {
  return (
    <section className="kg-section">
      <div className="kg-section-head">
        <h2 className="kg-section-title">Action execution log</h2>
        <span className="kg-section-meta">
          {board.actionHistory.length} runs
        </span>
      </div>

      {board.actionHistory.length === 0 ? (
        <div className="kg-glass kg-center-state">
          No actions executed yet. Trigger a stage action button on any card to
          see Agent dispatches and Shell outputs here.
        </div>
      ) : (
        <div className="kg-section">
          {board.actionHistory.map((run) => {
            const accent =
              run.status === "failed"
                ? { hex: "#f43f5e", glow: "rgba(244, 63, 94, 0.42)" }
                : run.status === "success"
                  ? STAGE_COLORS.emerald
                  : STAGE_COLORS.blue;

            const statusChipClass =
              run.status === "failed"
                ? "chip-rose"
                : run.status === "success"
                  ? "chip-emerald"
                  : "chip-teal";

            const statusText =
              run.actionKind === "shell_command" && run.exitCode !== null
                ? `exit ${run.exitCode}`
                : run.status;

            const style = {
              "--accent-color": accent.hex,
              "--accent-glow": accent.glow,
              cursor: "default",
            } as CSSProperties;

            const cardExists = board.cards.some((c) => c.id === run.cardId);

            return (
              <article key={run.id} className="kg-card" style={style}>
                <div className="kg-card-top">
                  <div className="kg-card-badges">
                    <button
                      type="button"
                      disabled={!cardExists}
                      onClick={() => cardExists && onSelectCard(run.cardId)}
                      className="chip chip-blue chip-mono"
                      style={{ cursor: cardExists ? "pointer" : "default" }}
                    >
                      {run.cardId}
                    </button>
                    <span className="chip chip-slate">{run.columnTitle}</span>
                    <span
                      className={`chip ${
                        run.actionKind === "shell_command"
                          ? "chip-amber"
                          : "chip-violet"
                      }`}
                    >
                      {run.actionLabel}
                    </span>
                  </div>
                  <span className={`chip chip-mono ${statusChipClass}`}>
                    {statusText}
                  </span>
                </div>

                <div className="kg-section-head">
                  <span
                    style={{ fontSize: 12, color: "var(--kg-text-primary)" }}
                  >
                    {run.summary}
                  </span>
                  <span className="kg-section-meta">
                    {formatRelativeTime(run.executedAt)}
                  </span>
                </div>

                {run.conversationId && (
                  <div className="kg-section-meta">
                    Conversation ID: {run.conversationId}
                  </div>
                )}

                {run.output && (
                  <pre className="kg-code-block">{run.output}</pre>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
