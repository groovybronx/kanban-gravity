import { useEffect, useMemo, useState } from "react";
import { matchesCardQuery } from "../../shared/knowledgeSearch.js";
import type { Board, Card, CardPriority } from "../../shared/types.js";
import type {
  ConvertIdeaInput,
  ProposeDecisionInput,
  UpdateCardInput,
} from "../hooks/useKanbanApp.js";
import { formatRelativeTime, PRIORITY_TOKENS } from "../theme.js";
import { Lightbulb, Pin, Star, StickyNote } from "lucide-react";
import { KnowledgePanel } from "./KnowledgePanel.js";

type LibraryView = "inbox" | "all" | "idea" | "note" | "knowledge";

export interface IdeasNotesNavigationTarget {
  subTab?: LibraryView;
  decisionId?: string;
}

export interface IdeasNotesTabProps {
  board: Board;
  isMutating: boolean;
  navigationTarget?: IdeasNotesNavigationTarget | null;
  onSelectCard: (cardId: string) => void;
  onNewCard: () => void;
  onUpdateCard: (input: UpdateCardInput) => Promise<unknown>;
  onArchiveCard: (cardId: string) => Promise<unknown>;
  onConvertIdea: (input: ConvertIdeaInput) => Promise<unknown>;
  onProposeDecision: (input: ProposeDecisionInput) => Promise<unknown>;
  onApproveDecision: (decisionId: string) => Promise<unknown>;
  onRejectDecision: (decisionId: string) => Promise<unknown>;
  onSupersedeDecision: (
    decisionId: string,
    supersededById: string,
  ) => Promise<unknown>;
}

const VIEW_LABELS: ReadonlyArray<{ view: LibraryView; label: string }> = [
  { view: "inbox", label: "Inbox" },
  { view: "all", label: "All" },
  { view: "idea", label: "Ideas" },
  { view: "note", label: "Notes" },
  { view: "knowledge", label: "Knowledge & Decisions" },
];

function matchesView(card: Card, view: LibraryView): boolean {
  switch (view) {
    case "inbox":
      return card.type === "idea" && card.ideaStatus === "inbox";
    case "idea":
      return card.type === "idea";
    case "note":
      return card.type === "note";
    case "all":
      return true;
    case "knowledge":
      return false;
  }
}

interface ConvertDraft {
  ideaId: string;
  title: string;
  priority: CardPriority;
}

export function IdeasNotesTab({
  board,
  isMutating,
  navigationTarget,
  onSelectCard,
  onNewCard,
  onUpdateCard,
  onArchiveCard,
  onConvertIdea,
  onProposeDecision,
  onApproveDecision,
  onRejectDecision,
  onSupersedeDecision,
}: IdeasNotesTabProps) {
  const [view, setView] = useState<LibraryView>(
    () =>
      navigationTarget?.subTab ??
      (navigationTarget?.decisionId ? "knowledge" : "inbox"),
  );

  useEffect(() => {
    if (navigationTarget?.subTab) {
      setView(navigationTarget.subTab);
    } else if (navigationTarget?.decisionId) {
      setView("knowledge");
    }
  }, [navigationTarget]);
  const [query, setQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("all");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [draft, setDraft] = useState<ConvertDraft | null>(null);

  const libraryCards = board.cards.filter(
    (c) => c.type === "idea" || c.type === "note",
  );

  const allTags = useMemo(
    () =>
      [...new Set(libraryCards.flatMap((c) => c.tags))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [libraryCards],
  );

  const normalizedQuery = query.trim().toLowerCase();
  const visible = libraryCards
    .filter((c) =>
      showArchived ? c.archivedAt !== null : c.archivedAt === null,
    )
    .filter((c) => matchesView(c, view))
    .filter((c) => matchesCardQuery(c, normalizedQuery, { includeNotes: true }))
    .filter((c) => tagFilter === "all" || c.tags.includes(tagFilter))
    .filter((c) => !pinnedOnly || c.pinned)
    .filter((c) => !favoritesOnly || c.favorite)
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  const inboxCount = libraryCards.filter(
    (c) => c.archivedAt === null && matchesView(c, "inbox"),
  ).length;
  const proposedDecisionCount = board.decisions.filter(
    (d) => d.status === "proposed",
  ).length;

  const submitConvert = async () => {
    if (!draft) return;
    const idea = board.cards.find((c) => c.id === draft.ideaId);
    const title = draft.title.trim();
    if (!idea || !title) return;
    const res = await onConvertIdea({
      ideaId: idea.id,
      title,
      description: idea.description,
      priority: draft.priority,
      tags: idea.tags,
    });
    if (res) {
      setDraft(null);
    }
  };

  return (
    <section className="kg-section">
      <div className="kg-section-head">
        <h2 className="kg-section-title">Ideas & Notes</h2>
        <button type="button" className="kg-btn kg-btn-sm" onClick={onNewCard}>
          + New
        </button>
      </div>

      <div className="kg-filter-bar" role="tablist" aria-label="Library view">
        {VIEW_LABELS.map(({ view: v, label }) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            className={`kg-btn kg-btn-sm ${view === v ? "kg-btn-primary" : ""}`}
            onClick={() => setView(v)}
          >
            {label}
            {v === "inbox" && inboxCount > 0 ? ` (${inboxCount})` : ""}
            {v === "knowledge" && proposedDecisionCount > 0
              ? ` (${proposedDecisionCount} pending)`
              : ""}
          </button>
        ))}
      </div>

      {view === "knowledge" ? (
        <KnowledgePanel
          board={board}
          isMutating={isMutating}
          focusedDecisionId={navigationTarget?.decisionId ?? null}
          onSelectCard={onSelectCard}
          onProposeDecision={onProposeDecision}
          onApproveDecision={onApproveDecision}
          onRejectDecision={onRejectDecision}
          onSupersedeDecision={onSupersedeDecision}
        />
      ) : (
        <>
          <div className="kg-filter-bar">
            <input
              className="kg-input"
              type="search"
              aria-label="Search ideas and notes"
              placeholder="Search title, content, tag…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              className="kg-form-select"
              aria-label="Filter by tag"
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
            >
              <option value="all">All tags</option>
              {allTags.map((tag) => (
                <option key={tag} value={tag}>
                  #{tag}
                </option>
              ))}
            </select>
            <label className="kg-check">
              <input
                type="checkbox"
                checked={pinnedOnly}
                onChange={(e) => setPinnedOnly(e.target.checked)}
              />
              <span>Pinned</span>
            </label>
            <label className="kg-check">
              <input
                type="checkbox"
                checked={favoritesOnly}
                onChange={(e) => setFavoritesOnly(e.target.checked)}
              />
              <span>Favorites</span>
            </label>
            <label className="kg-check">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              <span>Archived</span>
            </label>
          </div>

          {visible.length === 0 ? (
            <div className="kg-glass kg-center-state">
              {showArchived
                ? "No archived ideas or notes match these filters."
                : "Nothing here yet. Capture an idea or a note with + New."}
            </div>
          ) : (
            <div className="kg-library">
              {visible.map((card) => {
                const isIdea = card.type === "idea";
                const archived = card.archivedAt !== null;
                const canConvert =
                  isIdea && !archived && card.ideaStatus !== "converted";
                return (
                  <article
                    key={card.id}
                    className="kg-card"
                    onClick={() => onSelectCard(card.id)}
                  >
                    <div className="kg-card-top">
                      <div className="kg-card-badges">
                        <span
                          className={`chip chip-mono ${isIdea ? "chip-teal" : "chip-cyan"}`}
                        >
                          {card.id}
                        </span>
                        <span className="chip chip-slate">
                          {isIdea ? (
                            <>
                              <Lightbulb
                                size={12}
                                strokeWidth={1.75}
                                className="kg-icon"
                              />{" "}
                              {card.ideaStatus}
                            </>
                          ) : (
                            <>
                              <StickyNote
                                size={12}
                                strokeWidth={1.75}
                                className="kg-icon"
                              />{" "}
                              note
                            </>
                          )}
                        </span>
                      </div>
                      <div
                        className="kg-card-moves"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className={`kg-btn kg-btn-sm kg-btn-icon`}
                          disabled={isMutating}
                          title={card.pinned ? "Unpin" : "Pin"}
                          aria-pressed={card.pinned}
                          onClick={() =>
                            void onUpdateCard({
                              cardId: card.id,
                              pinned: !card.pinned,
                            })
                          }
                        >
                          <Pin
                            size={12}
                            strokeWidth={1.75}
                            className="kg-icon"
                            fill={card.pinned ? "currentColor" : "none"}
                          />
                        </button>
                        <button
                          type="button"
                          className="kg-btn kg-btn-sm kg-btn-icon"
                          disabled={isMutating}
                          title={card.favorite ? "Remove favorite" : "Favorite"}
                          aria-pressed={card.favorite}
                          onClick={() =>
                            void onUpdateCard({
                              cardId: card.id,
                              favorite: !card.favorite,
                            })
                          }
                        >
                          <Star
                            size={12}
                            strokeWidth={1.75}
                            className="kg-icon"
                            fill={card.favorite ? "currentColor" : "none"}
                          />
                        </button>
                      </div>
                    </div>

                    <div>
                      <h3 className="kg-card-title">{card.title}</h3>
                      {card.description.trim().length > 0 && (
                        <p className="kg-card-desc">{card.description}</p>
                      )}
                    </div>

                    <div
                      className="kg-card-footer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="kg-card-badges">
                        {card.tags.slice(0, 3).map((tag) => (
                          <span key={tag} className="chip chip-slate">
                            #{tag}
                          </span>
                        ))}
                        <span className="kg-muted">
                          {formatRelativeTime(card.updatedAt)}
                        </span>
                      </div>
                      <div className="kg-card-badges">
                        {isIdea &&
                          !archived &&
                          card.ideaStatus !== "converted" && (
                            <select
                              className="kg-form-select kg-btn-sm"
                              aria-label="Idea status"
                              disabled={isMutating}
                              value={card.ideaStatus}
                              onChange={(e) =>
                                void onUpdateCard({
                                  cardId: card.id,
                                  ideaStatus: e.target.value as
                                    "inbox" | "exploring" | "planned",
                                })
                              }
                            >
                              <option value="inbox">Inbox</option>
                              <option value="exploring">Exploring</option>
                              <option value="planned">Planned</option>
                            </select>
                          )}
                        {canConvert && (
                          <button
                            type="button"
                            className="kg-btn kg-btn-sm"
                            disabled={isMutating}
                            onClick={() =>
                              setDraft({
                                ideaId: card.id,
                                title: card.title,
                                priority: card.priority,
                              })
                            }
                          >
                            → Task
                          </button>
                        )}
                        {!archived ? (
                          <button
                            type="button"
                            className="kg-btn kg-btn-sm"
                            disabled={isMutating}
                            onClick={() => void onArchiveCard(card.id)}
                          >
                            Archive
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="kg-btn kg-btn-sm"
                            disabled={isMutating}
                            onClick={() =>
                              void onUpdateCard({
                                cardId: card.id,
                                restore: true,
                              })
                            }
                          >
                            Restore
                          </button>
                        )}
                      </div>
                    </div>

                    {draft?.ideaId === card.id && (
                      <div
                        className="kg-convert-form"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          className="kg-input"
                          aria-label="Task title"
                          value={draft.title}
                          onChange={(e) =>
                            setDraft({ ...draft, title: e.target.value })
                          }
                        />
                        <select
                          className="kg-form-select"
                          aria-label="Task priority"
                          value={draft.priority}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              priority: e.target.value as CardPriority,
                            })
                          }
                        >
                          {(Object.keys(PRIORITY_TOKENS) as CardPriority[]).map(
                            (p) => (
                              <option key={p} value={p}>
                                {PRIORITY_TOKENS[p].label}
                              </option>
                            ),
                          )}
                        </select>
                        <button
                          type="button"
                          className="kg-btn kg-btn-sm kg-btn-primary"
                          onClick={() => void submitConvert()}
                        >
                          Create task
                        </button>
                        <button
                          type="button"
                          className="kg-btn kg-btn-sm"
                          onClick={() => setDraft(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
