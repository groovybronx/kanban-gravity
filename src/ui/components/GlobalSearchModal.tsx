import { useMemo, useState } from "react";
import type { Board, Card, Decision, Message } from "../../shared/types.js";

export interface GlobalSearchModalProps {
  board: Board;
  onClose: () => void;
  onSelectCard: (cardId: string) => void;
  onNavigateTab: (tab: "ideas" | "conversations") => void;
}

function matchesTerms(terms: string[], haystack: string): boolean {
  if (terms.length === 0) return true;
  const lower = haystack.toLowerCase();
  return terms.every((term) => lower.includes(term));
}

export function GlobalSearchModal({
  board,
  onClose,
  onSelectCard,
  onNavigateTab,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState("");
  const terms = useMemo(
    () => query.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [query],
  );

  const results = useMemo(() => {
    const cards: Card[] = board.cards
      .filter((c) => c.archivedAt === null)
      .filter((c) =>
        matchesTerms(
          terms,
          [
            c.id,
            c.title,
            c.description,
            c.notes,
            c.category ?? "",
            ...c.tags.map((t) => `#${t} ${t}`),
          ].join(" "),
        ),
      )
      .slice(0, 8);

    const decisions: Decision[] = board.decisions
      .filter((d) =>
        matchesTerms(
          terms,
          [
            d.id,
            d.title,
            d.description,
            d.rationale,
            d.category ?? "",
            ...d.tags.map((t) => `#${t} ${t}`),
          ].join(" "),
        ),
      )
      .slice(0, 6);

    const messages: Message[] = board.messages
      .filter((m) => matchesTerms(terms, `${m.content} ${m.authorType}`))
      .slice(-6)
      .reverse();

    return { cards, decisions, messages };
  }, [board.cards, board.decisions, board.messages, terms]);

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
        <div className="kg-modal-head">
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
                    onNavigateTab("ideas");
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

              {results.messages.map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  className="kg-card"
                  style={{ textAlign: "left", width: "100%" }}
                  onClick={() => {
                    if (msg.cardId) {
                      onSelectCard(msg.cardId);
                    } else {
                      onNavigateTab("conversations");
                    }
                    onClose();
                  }}
                >
                  <div className="kg-card-top">
                    <div className="kg-card-badges">
                      <span className="chip chip-amber">
                        message · {msg.authorType}
                      </span>
                    </div>
                  </div>
                  <div className="kg-card-desc">{msg.content}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
