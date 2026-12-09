import { type FormEvent, useMemo, useState } from "react";
import type { Board, Card } from "../../../shared/types.js";
import { useDeadlineClock } from "../../hooks/useDeadlineClock.js";
import type { SendConversationMessageInput } from "../../hooks/useKanbanApp.js";
import {
  AUTHOR_BADGE,
  formatRelativeTime,
  formatRetryCooldown,
  INSTRUCTION_BADGE,
} from "../../theme.js";

interface CardConversationSectionProps {
  board: Board;
  card: Card;
  isMutating: boolean;
  canMessage: boolean;
  onSendMessage: (input: SendConversationMessageInput) => Promise<unknown>;
  onRetryInstruction: (
    instructionId: string,
    options?: { force?: boolean },
  ) => Promise<unknown>;
}

export function CardConversationSection({
  board,
  card,
  isMutating,
  canMessage,
  onSendMessage,
  onRetryInstruction,
}: CardConversationSectionProps) {
  const [chatText, setChatText] = useState("");

  const cardMessages = useMemo(
    () =>
      board.messages
        .filter((m) => m.cardId === card.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [board.messages, card.id],
  );

  const cardInstructions = useMemo(
    () =>
      board.pendingInstructions
        .filter((ins) => ins.taskId === card.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [board.pendingInstructions, card.id],
  );

  const retryDeadlines = useMemo(
    () => cardInstructions.map((ins) => ins.nextRetryAt),
    [cardInstructions],
  );
  const nowMs = useDeadlineClock(retryDeadlines);

  const handleSendCardMessage = async (e: FormEvent) => {
    e.preventDefault();
    const content = chatText.trim();
    if (!content) return;
    const res = await onSendMessage({
      cardId: card.id,
      conversationId: `card:${card.id}`,
      content,
      dispatchToAgent: true,
    });
    if (res) {
      setChatText("");
    }
  };

  return (
    <div className="kg-section">
      <div className="kg-section-head">
        <span className="kg-label">
          Contextual conversation ({cardMessages.length})
        </span>
        {cardInstructions.length > 0 && (
          <span className="kg-section-meta">
            {cardInstructions.length} queued/tracked instruction
            {cardInstructions.length === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {cardMessages.length === 0 ? (
        <span className="kg-section-meta">
          No messages on this card yet. Send a message below to discuss with the
          agent.
        </span>
      ) : (
        <div className="kg-message-list kg-message-list-compact">
          {cardMessages.map((msg) => {
            const badge = AUTHOR_BADGE[msg.authorType];
            return (
              <div
                key={msg.id}
                className={`kg-message kg-message-${msg.authorType}`}
              >
                <div className="kg-message-meta">
                  <span className={`chip ${badge.chipClass}`}>
                    {badge.label}
                  </span>
                  <span className="kg-muted">
                    {formatRelativeTime(msg.createdAt)}
                  </span>
                </div>
                <div className="kg-message-body">{msg.content}</div>
              </div>
            );
          })}
        </div>
      )}

      {cardInstructions.length > 0 && (
        <div className="kg-list" style={{ marginTop: 6 }}>
          {cardInstructions.slice(0, 4).map((ins) => {
            const badge = INSTRUCTION_BADGE[ins.status];
            const cooldown = formatRetryCooldown(ins.nextRetryAt, nowMs);
            return (
              <div key={ins.id} className="kg-glass kg-instruction-mini">
                <span className={`chip ${badge.chipClass}`}>{badge.label}</span>
                <span className="kg-instruction-mini-text">
                  {ins.content}
                  {ins.nextRetryAt ? ` (${cooldown.label})` : ""}
                </span>
                {(ins.status === "queued" || ins.status === "failed") && (
                  <>
                    <button
                      type="button"
                      className="kg-btn kg-btn-sm"
                      disabled={isMutating}
                      onClick={() => void onRetryInstruction(ins.id)}
                    >
                      Retry
                    </button>
                    {cooldown.isCoolingDown && (
                      <button
                        type="button"
                        className="kg-btn kg-btn-sm"
                        disabled={isMutating}
                        onClick={() =>
                          void onRetryInstruction(ins.id, { force: true })
                        }
                      >
                        Force retry
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      <form
        className="kg-composer"
        style={{ marginTop: 8 }}
        onSubmit={(e) => void handleSendCardMessage(e)}
      >
        <textarea
          className="kg-textarea"
          rows={2}
          value={chatText}
          onChange={(e) => setChatText(e.target.value)}
          placeholder={
            canMessage
              ? `Message the agent about ${card.id}…`
              : `Queue an instruction for ${card.id} (agent offline — will stay Queued)…`
          }
          disabled={isMutating}
        />
        <div className="kg-composer-footer">
          <span className="kg-section-meta">
            {canMessage
              ? "Saves to history & dispatches with card + approved decision context."
              : "Agent unavailable — saves to history & queues instruction for MCP fetch."}
          </span>
          <button
            type="submit"
            className="kg-btn kg-btn-primary kg-btn-sm"
            disabled={isMutating || !chatText.trim()}
          >
            Send message
          </button>
        </div>
      </form>
    </div>
  );
}
