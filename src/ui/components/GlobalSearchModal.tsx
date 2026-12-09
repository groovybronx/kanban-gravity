import { useEffect, useMemo, useState } from "react";
import { searchBoardKnowledge } from "../../shared/knowledgeSearch.js";
import type { Board } from "../../shared/types.js";

export interface GlobalSearchModalProps {
  board: Board;
  onClose: () => void;
  onSelectCard: (cardId: string) => void;
  onSelectDecision: (decisionId: string) => void;
  onSelectGeneralMessage: () => void;
}

export function GlobalSearchModal({
  board,
  onClose,
  onSelectCard,
  onSelectDecision,
  onSelectGeneralMessage,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState("");
  const [expandedOrphanMsgId, setExpandedOrphanMsgId] = useState<string | null>(
    null,
  );

  const cardIdSet = useMemo(
    () => new Set(board.cards.map((c) => c.id)),
    [board.cards],
  );

  const results = useMemo(() => {
    const matched = searchBoardKnowledge(board, {
      query,
      includeMessages: true,
      limit: 20,
    });
    return {
      cards: matched.cards.slice(0, 8),
      decisions: matched.decisions.slice(0, 6),
      messages: matched.messages.slice(0, 6),
    };
  }, [board, query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const totalCount =
    results.cards.length + results.decisions.length + results.messages.length;

  return (
    <div
      className="kg-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Global project search"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="kg-modal kg-glass" style={{ maxWidth: 640 }}>
        <div className="kg-modal-header">
          <h3 className="kg-modal-title">Search Project</h3>
          <button
            type="button"
            className="kg-btn kg-btn-sm kg-btn-icon"
            onClick={onClose}
            aria-label="Close search"
          >
            ✕
          </button>
        </div>
        <div className="kg-modal-body">
          <input
            autoFocus
            className="kg-input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search cards, notes, decisions, messages, or #tags…"
            aria-label="Global search query"
          />

          {totalCount === 0 ? (
            <div className="kg-center-state kg-muted">
              No matching cards, decisions, or messages.
            </div>
          ) : (
            <div
              className="kg-list"
              style={{ maxHeight: 380, overflowY: "auto" }}
            >
              {results.cards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  className="kg-card"
                  style={{ textAlign: "left", width: "100%" }}
                  onClick={() => {
                    onSelectCard(card.id);
                    onClose();
                  }}
                >
                  <div className="kg-card-top">
                    <div className="kg-card-badges">
                      <span className="chip chip-cyan">{card.type}</span>
                      <span className="chip chip-mono chip-slate">
                        {card.id}
                      </span>
                      {card.category && (
                        <span className="chip chip-violet">
                          {card.category}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="kg-card-title">{card.title}</div>
                </button>
              ))}

              {results.decisions.map((dec) => (
                <button
                  key={dec.id}
                  type="button"
                  className="kg-card"
                  style={{ textAlign: "left", width: "100%" }}
                  onClick={() => {
                    onSelectDecision(dec.id);
                    onClose();
                  }}
                >
                  <div className="kg-card-top">
                    <div className="kg-card-badges">
                      <span className="chip chip-emerald">
                        decision · {dec.status}
                      </span>
                      <span className="chip chip-mono chip-slate">
                        {dec.id}
                      </span>
                      {dec.category && (
                        <span className="chip chip-violet">{dec.category}</span>
                      )}
                    </div>
                  </div>
                  <div className="kg-card-title">{dec.title}</div>
                </button>
              ))}

              {results.messages.map((msg) => {
                const hasValidCard =
                  msg.cardId !== null && cardIdSet.has(msg.cardId);
                const isOrphan = msg.cardId !== null && !hasValidCard;
                const isExpanded = expandedOrphanMsgId === msg.id;

                return (
                  <button
                    key={msg.id}
                    type="button"
                    className="kg-card"
                    style={{ textAlign: "left", width: "100%" }}
                    onClick={() => {
                      if (hasValidCard && msg.cardId) {
                        onSelectCard(msg.cardId);
                        onClose();
                      } else if (isOrphan) {
                        setExpandedOrphanMsgId(isExpanded ? null : msg.id);
                      } else {
                        onSelectGeneralMessage();
                        onClose();
                      }
                    }}
                  >
                    <div className="kg-card-top">
                      <div className="kg-card-badges">
                        <span className="chip chip-amber">
                          message · {msg.authorType}
                        </span>
                        {isOrphan ? (
                          <span className="chip chip-slate">
                            deleted card ({msg.cardId})
                          </span>
                        ) : msg.cardId ? (
                          <span className="chip chip-mono chip-slate">
                            {msg.cardId}
                          </span>
                        ) : (
                          <span className="chip chip-slate">General</span>
                        )}
                      </div>
                    </div>
                    <div
                      className="kg-card-desc"
                      style={
                        isExpanded
                          ? { whiteSpace: "pre-wrap", WebkitLineClamp: "unset" }
                          : undefined
                      }
                    >
                      {msg.content}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
