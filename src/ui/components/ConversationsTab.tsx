import { useEffect, useMemo, useState } from "react";
import type {
  Board,
  Card,
  Message,
  PendingInstruction,
  PendingInstructionStatus,
} from "../../shared/types.js";
import type {
  QueueInstructionInput,
  SendConversationMessageInput,
} from "../hooks/useKanbanApp.js";
import { useDeadlineClock } from "../hooks/useDeadlineClock.js";
import { formatRelativeTime, formatRetryCooldown } from "../theme.js";

export interface ConversationsTabProps {
  board: Board;
  canMessage: boolean;
  isMutating: boolean;
  focusGeneralNonce?: number;
  onSelectCard: (cardId: string) => void;
  onSendMessage: (input: SendConversationMessageInput) => Promise<unknown>;
  onQueueInstruction: (input: QueueInstructionInput) => Promise<unknown>;
  onRetryInstruction: (
    instructionId: string,
    options?: { force?: boolean },
  ) => Promise<unknown>;
  onAcknowledgeInstruction: (instructionId: string) => Promise<unknown>;
}

type InstructionFilter = "all" | PendingInstructionStatus;

const INSTRUCTION_BADGE: Record<
  PendingInstructionStatus,
  { label: string; chipClass: string }
> = {
  queued: { label: "Queued", chipClass: "chip-amber" },
  delivered: { label: "Delivered", chipClass: "chip-blue" },
  acknowledged: { label: "Acknowledged", chipClass: "chip-emerald" },
  failed: { label: "Failed", chipClass: "chip-rose" },
};

const AUTHOR_BADGE: Record<
  Message["authorType"],
  { label: string; chipClass: string }
> = {
  user: { label: "You", chipClass: "chip-teal" },
  agent: { label: "Agent", chipClass: "chip-violet" },
  system: { label: "System", chipClass: "chip-slate" },
};

const GENERAL_THREAD_KEY = "__general__";

export function ConversationsTab({
  board,
  canMessage,
  isMutating,
  focusGeneralNonce = 0,
  onSelectCard,
  onSendMessage,
  onQueueInstruction,
  onRetryInstruction,
  onAcknowledgeInstruction,
}: ConversationsTabProps) {
  const [selectedThreadKey, setSelectedThreadKey] =
    useState<string>(GENERAL_THREAD_KEY);

  useEffect(() => {
    if (focusGeneralNonce > 0) {
      setSelectedThreadKey(GENERAL_THREAD_KEY);
    }
  }, [focusGeneralNonce]);
  const [composerText, setComposerText] = useState("");
  const [dispatchToAgent, setDispatchToAgent] = useState(true);
  const [instructionFilter, setInstructionFilter] =
    useState<InstructionFilter>("all");
  const [queueText, setQueueText] = useState("");
  const [queueTaskId, setQueueTaskId] = useState<string>("");
  const [showQueueComposer, setShowQueueComposer] = useState(false);

  const cardById = useMemo(() => {
    const map = new Map<string, Card>();
    for (const card of board.cards) {
      map.set(card.id, card);
    }
    return map;
  }, [board.cards]);

  const activeCards = useMemo(
    () =>
      board.cards.filter(
        (c) =>
          c.archivedAt === null && (c.type === "task" || c.type === "idea"),
      ),
    [board.cards],
  );

  // Build thread summaries: General + every card that has messages/instructions (or is selected)
  const cardThreads = useMemo(() => {
    const counts = new Map<string, { msgCount: number; lastAt: string }>();
    for (const msg of board.messages) {
      if (!msg.cardId) continue;
      const prev = counts.get(msg.cardId);
      if (!prev) {
        counts.set(msg.cardId, { msgCount: 1, lastAt: msg.createdAt });
      } else {
        counts.set(msg.cardId, {
          msgCount: prev.msgCount + 1,
          lastAt: msg.createdAt > prev.lastAt ? msg.createdAt : prev.lastAt,
        });
      }
    }
    for (const ins of board.pendingInstructions) {
      if (!ins.taskId) continue;
      const prev = counts.get(ins.taskId);
      if (!prev) {
        counts.set(ins.taskId, { msgCount: 0, lastAt: ins.createdAt });
      }
    }

    const list: Array<{ card: Card; msgCount: number; lastAt: string }> = [];
    for (const [cardId, meta] of counts.entries()) {
      const card = cardById.get(cardId);
      if (card) {
        list.push({ card, msgCount: meta.msgCount, lastAt: meta.lastAt });
      }
    }
    if (
      selectedThreadKey !== GENERAL_THREAD_KEY &&
      !counts.has(selectedThreadKey)
    ) {
      const selectedCard = cardById.get(selectedThreadKey);
      if (selectedCard) {
        list.unshift({
          card: selectedCard,
          msgCount: 0,
          lastAt: selectedCard.updatedAt,
        });
      }
    }

    return list.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  }, [board.messages, board.pendingInstructions, cardById, selectedThreadKey]);

  const generalMessages = useMemo(
    () =>
      board.messages
        .filter((m) => m.cardId === null)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [board.messages],
  );

  const selectedCard =
    selectedThreadKey === GENERAL_THREAD_KEY
      ? null
      : (cardById.get(selectedThreadKey) ?? null);

  const threadMessages = useMemo(() => {
    if (selectedThreadKey === GENERAL_THREAD_KEY) {
      return generalMessages;
    }
    return board.messages
      .filter((m) => m.cardId === selectedThreadKey)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [board.messages, generalMessages, selectedThreadKey]);

  const instructionCounts = useMemo(() => {
    const counts: Record<InstructionFilter, number> = {
      all: board.pendingInstructions.length,
      queued: 0,
      delivered: 0,
      acknowledged: 0,
      failed: 0,
    };
    for (const ins of board.pendingInstructions) {
      counts[ins.status] += 1;
    }
    return counts;
  }, [board.pendingInstructions]);

  const filteredInstructions = useMemo(() => {
    const items =
      instructionFilter === "all"
        ? board.pendingInstructions
        : board.pendingInstructions.filter(
            (ins) => ins.status === instructionFilter,
          );
    return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [board.pendingInstructions, instructionFilter]);

  const retryDeadlines = useMemo(
    () => filteredInstructions.map((ins) => ins.nextRetryAt),
    [filteredInstructions],
  );
  const nowMs = useDeadlineClock(retryDeadlines);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = composerText.trim();
    if (!content) return;
    const res = await onSendMessage({
      cardId: selectedCard ? selectedCard.id : null,
      conversationId: selectedCard
        ? `card:${selectedCard.id}`
        : "project:general",
      content,
      dispatchToAgent,
    });
    if (res) {
      setComposerText("");
    }
  };

  const handleQueueSubmit = async (
    e: React.FormEvent,
    attemptDelivery: boolean,
  ) => {
    e.preventDefault();
    const content = queueText.trim();
    if (!content) return;
    const res = await onQueueInstruction({
      taskId: queueTaskId || null,
      conversationId: queueTaskId ? `card:${queueTaskId}` : "project:general",
      content,
      attemptDelivery,
    });
    if (res) {
      setQueueText("");
      setShowQueueComposer(false);
    }
  };

  return (
    <div className="kg-conv-layout">
      {/* Left/Top: Conversation Threads & Active Thread */}
      <section className="kg-section">
        <div className="kg-section-head">
          <h2 className="kg-section-title">Conversations</h2>
          <span className="kg-section-meta">
            {board.messages.length} message
            {board.messages.length === 1 ? "" : "s"}
          </span>
        </div>

        <div className="kg-conv-grid">
          {/* Thread selector */}
          <aside className="kg-glass kg-thread-sidebar">
            <div className="kg-thread-sidebar-head">
              <span className="kg-label">Threads</span>
              <select
                className="kg-form-select kg-btn-sm"
                aria-label="Open card conversation"
                value=""
                onChange={(e) => {
                  if (e.target.value) {
                    setSelectedThreadKey(e.target.value);
                  }
                }}
              >
                <option value="">+ Card thread…</option>
                {activeCards.map((card) => (
                  <option key={card.id} value={card.id}>
                    [{card.type}] {card.id} — {card.title}
                  </option>
                ))}
              </select>
            </div>

            <div
              className="kg-thread-list"
              role="tablist"
              aria-label="Conversation threads"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedThreadKey === GENERAL_THREAD_KEY}
                className={`kg-thread-item ${selectedThreadKey === GENERAL_THREAD_KEY ? "active" : ""}`}
                onClick={() => setSelectedThreadKey(GENERAL_THREAD_KEY)}
              >
                <div className="kg-thread-item-top">
                  <strong># Project General</strong>
                  <span className="chip chip-mono chip-slate">
                    {generalMessages.length}
                  </span>
                </div>
                <span className="kg-muted">
                  Project-wide questions &amp; direction
                </span>
              </button>

              {cardThreads.map(({ card, msgCount, lastAt }) => (
                <button
                  key={card.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedThreadKey === card.id}
                  className={`kg-thread-item ${selectedThreadKey === card.id ? "active" : ""}`}
                  onClick={() => setSelectedThreadKey(card.id)}
                >
                  <div className="kg-thread-item-top">
                    <span className="kg-thread-item-title">
                      <span className="chip chip-mono chip-slate">
                        {card.id}
                      </span>{" "}
                      {card.title}
                    </span>
                    <span className="chip chip-mono chip-slate">
                      {msgCount}
                    </span>
                  </div>
                  <span className="kg-muted">
                    {card.type} · {formatRelativeTime(lastAt)}
                  </span>
                </button>
              ))}
            </div>
          </aside>

          {/* Active thread panel */}
          <div className="kg-glass kg-thread-main">
            <div className="kg-thread-header">
              <div>
                <h3 className="kg-thread-title">
                  {selectedCard ? (
                    <>
                      <span className="chip chip-mono chip-slate">
                        {selectedCard.id}
                      </span>{" "}
                      {selectedCard.title}
                    </>
                  ) : (
                    "# Project General Conversation"
                  )}
                </h3>
                <p className="kg-muted">
                  {selectedCard
                    ? `Contextual thread for this ${selectedCard.type}. Messages include card & approved decision context.`
                    : `General project thread for ${board.name}.`}
                </p>
              </div>
              {selectedCard && (
                <button
                  type="button"
                  className="kg-btn kg-btn-sm"
                  onClick={() => onSelectCard(selectedCard.id)}
                >
                  Open card
                </button>
              )}
            </div>

            <div className="kg-message-list">
              {threadMessages.length === 0 ? (
                <div className="kg-muted kg-empty-inline">
                  No messages in this thread yet. Start the conversation below.
                </div>
              ) : (
                threadMessages.map((msg) => {
                  const badge = AUTHOR_BADGE[msg.authorType];
                  return (
                    <article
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
                    </article>
                  );
                })
              )}
            </div>

            <form className="kg-composer" onSubmit={handleSendMessage}>
              <textarea
                className="kg-textarea"
                rows={3}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                placeholder={
                  selectedCard
                    ? `Message the agent about ${selectedCard.id}…`
                    : "Write a project-wide message or instruction…"
                }
                disabled={isMutating}
              />
              <div className="kg-composer-footer">
                <label className="kg-check">
                  <input
                    type="checkbox"
                    checked={dispatchToAgent}
                    onChange={(e) => setDispatchToAgent(e.target.checked)}
                  />
                  <span>
                    Queue instruction for agent
                    {!canMessage && dispatchToAgent
                      ? " (agent offline — will stay Queued)"
                      : ""}
                  </span>
                </label>
                <button
                  type="submit"
                  className="kg-btn kg-btn-primary kg-btn-sm"
                  disabled={isMutating || !composerText.trim()}
                >
                  Send message
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>

      {/* Bottom: PendingInstruction Queue */}
      <section className="kg-section">
        <div className="kg-section-head">
          <div>
            <h2 className="kg-section-title">Instruction Queue</h2>
            <span className="kg-section-meta">
              Queued ≠ Delivered ≠ Acknowledged — agents fetch &amp; acknowledge
              via MCP
            </span>
          </div>
          <button
            type="button"
            className="kg-btn kg-btn-sm"
            onClick={() => setShowQueueComposer((prev) => !prev)}
          >
            {showQueueComposer ? "Close" : "+ Queue instruction"}
          </button>
        </div>

        {showQueueComposer && (
          <form
            className="kg-glass kg-queue-form"
            onSubmit={(e) => handleQueueSubmit(e, false)}
          >
            <div className="kg-grid-2">
              <div className="kg-field">
                <label className="kg-label" htmlFor="kg-queue-task">
                  Scope (optional card)
                </label>
                <select
                  id="kg-queue-task"
                  className="kg-form-select"
                  value={queueTaskId}
                  onChange={(e) => setQueueTaskId(e.target.value)}
                >
                  <option value="">Project general</option>
                  {activeCards.map((card) => (
                    <option key={card.id} value={card.id}>
                      [{card.type}] {card.id} — {card.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="kg-field">
                <label className="kg-label" htmlFor="kg-queue-content">
                  Instruction
                </label>
                <input
                  id="kg-queue-content"
                  className="kg-input"
                  value={queueText}
                  onChange={(e) => setQueueText(e.target.value)}
                  placeholder="Describe what the agent should do when available…"
                  required
                />
              </div>
            </div>
            <div className="kg-queue-form-actions">
              <button
                type="submit"
                className="kg-btn kg-btn-sm"
                disabled={isMutating || !queueText.trim()}
              >
                Save as Queued
              </button>
              {canMessage && (
                <button
                  type="button"
                  className="kg-btn kg-btn-primary kg-btn-sm"
                  disabled={isMutating || !queueText.trim()}
                  onClick={(e) => handleQueueSubmit(e, true)}
                >
                  Queue &amp; Deliver now
                </button>
              )}
            </div>
          </form>
        )}

        <div
          className="kg-filter-bar"
          role="tablist"
          aria-label="Instruction status filter"
        >
          {(
            ["all", "queued", "delivered", "acknowledged", "failed"] as const
          ).map((status) => (
            <button
              key={status}
              type="button"
              role="tab"
              aria-selected={instructionFilter === status}
              className={`kg-filter-pill ${instructionFilter === status ? "active" : ""}`}
              onClick={() => setInstructionFilter(status)}
            >
              {status === "all" ? "All" : INSTRUCTION_BADGE[status].label}
              <span className="kg-tab-count">{instructionCounts[status]}</span>
            </button>
          ))}
        </div>

        {filteredInstructions.length === 0 ? (
          <div className="kg-glass kg-center-state">
            No instructions in this state.
          </div>
        ) : (
          <div className="kg-list">
            {filteredInstructions.map((ins: PendingInstruction) => {
              const badge = INSTRUCTION_BADGE[ins.status];
              const linkedCard = ins.taskId ? cardById.get(ins.taskId) : null;
              const cooldown = formatRetryCooldown(ins.nextRetryAt, nowMs);
              return (
                <article key={ins.id} className="kg-glass kg-instruction-card">
                  <div className="kg-card-top">
                    <div className="kg-card-badges">
                      <span className={`chip ${badge.chipClass}`}>
                        {badge.label}
                      </span>
                      <span className="chip chip-mono chip-slate">
                        {ins.id}
                      </span>
                      {linkedCard && (
                        <button
                          type="button"
                          className="kg-link-btn"
                          onClick={() => onSelectCard(linkedCard.id)}
                        >
                          {linkedCard.id}: {linkedCard.title}
                        </button>
                      )}
                      {ins.retryCount > 0 && (
                        <span className="chip chip-mono chip-rose">
                          retries: {ins.retryCount}
                        </span>
                      )}
                    </div>
                    <div className="kg-card-moves">
                      {(ins.status === "queued" || ins.status === "failed") && (
                        <>
                          <button
                            type="button"
                            className="kg-btn kg-btn-sm"
                            disabled={isMutating}
                            onClick={() => onRetryInstruction(ins.id)}
                          >
                            Retry delivery
                          </button>
                          {cooldown.isCoolingDown && (
                            <button
                              type="button"
                              className="kg-btn kg-btn-sm"
                              disabled={isMutating}
                              onClick={() =>
                                onRetryInstruction(ins.id, { force: true })
                              }
                            >
                              Force retry
                            </button>
                          )}
                        </>
                      )}
                      {(ins.status === "queued" ||
                        ins.status === "delivered") && (
                        <button
                          type="button"
                          className="kg-btn kg-btn-sm"
                          disabled={isMutating}
                          onClick={() => onAcknowledgeInstruction(ins.id)}
                        >
                          Mark acknowledged
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="kg-instruction-content">{ins.content}</p>
                  {ins.error && (
                    <div className="kg-inline-error">Error: {ins.error}</div>
                  )}
                  <div className="kg-instruction-meta kg-muted">
                    <span>Created {formatRelativeTime(ins.createdAt)}</span>
                    {ins.lastAttemptAt && (
                      <span>
                        · Last attempt {formatRelativeTime(ins.lastAttemptAt)}
                      </span>
                    )}
                    {ins.nextRetryAt && <span>· {cooldown.label}</span>}
                    {ins.deliveredAt && (
                      <span>
                        · Delivered {formatRelativeTime(ins.deliveredAt)}
                      </span>
                    )}
                    {ins.acknowledgedAt && (
                      <span>
                        · Acknowledged {formatRelativeTime(ins.acknowledgedAt)}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
