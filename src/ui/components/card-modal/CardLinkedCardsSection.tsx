import { useMemo, useState } from "react";
import type { Board, Card } from "../../../shared/types.js";

interface CardLinkedCardsSectionProps {
  board: Board;
  card: Card;
  isMutating: boolean;
  onSelectCard: (cardId: string) => void;
  onLinkCards: (sourceCardId: string, targetCardId: string) => Promise<unknown>;
}

export function CardLinkedCardsSection({
  board,
  card,
  isMutating,
  onSelectCard,
  onLinkCards,
}: CardLinkedCardsSectionProps) {
  const [linkTargetId, setLinkTargetId] = useState("");

  const linkedCards = useMemo(() => {
    const idSet = new Set(card.linkedCardIds);
    return board.cards.filter((c) => idSet.has(c.id));
  }, [board.cards, card.linkedCardIds]);

  const linkableCards = useMemo(() => {
    const linkedSet = new Set(card.linkedCardIds);
    return board.cards.filter(
      (c) => c.id !== card.id && c.archivedAt === null && !linkedSet.has(c.id),
    );
  }, [board.cards, card.id, card.linkedCardIds]);

  const handleLinkSelectedCard = async () => {
    if (!linkTargetId) return;
    const res = await onLinkCards(card.id, linkTargetId);
    if (res) {
      setLinkTargetId("");
    }
  };

  return (
    <div className="kg-section">
      <span className="kg-label">
        Linked ideas, notes &amp; tasks ({linkedCards.length})
      </span>
      {linkedCards.length === 0 ? (
        <span className="kg-section-meta">
          No linked cards yet. Connect related ideas, notes, or tasks.
        </span>
      ) : (
        <div className="kg-card-badges">
          {linkedCards.map((linked) => (
            <button
              key={linked.id}
              type="button"
              className="kg-btn kg-btn-sm"
              onClick={() => onSelectCard(linked.id)}
            >
              <span className="chip chip-mono chip-slate">{linked.type}</span>
              <span>
                {linked.id}: {linked.title}
              </span>
            </button>
          ))}
        </div>
      )}
      {linkableCards.length > 0 && (
        <div style={{ display: "flex", gap: 6 }}>
          <select
            className="kg-form-select"
            aria-label="Select card to link"
            value={linkTargetId}
            onChange={(e) => setLinkTargetId(e.target.value)}
          >
            <option value="">Link another card…</option>
            {linkableCards.map((cand) => (
              <option key={cand.id} value={cand.id}>
                [{cand.type}] {cand.id} — {cand.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="kg-btn kg-btn-sm"
            disabled={isMutating || !linkTargetId}
            onClick={() => void handleLinkSelectedCard()}
          >
            Link card
          </button>
        </div>
      )}
    </div>
  );
}
