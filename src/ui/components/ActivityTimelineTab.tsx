import { useMemo, useState } from "react";
import {
  type ActivityActorCategory,
  classifyActivityActor,
  filterActivityEvents,
} from "../../shared/activity.js";
import {
  type ActivityEventType,
  ActivityEventTypeSchema,
  type Board,
} from "../../shared/types.js";
import { formatRelativeTime } from "../theme.js";

export interface ActivityTimelineTabProps {
  board: Board;
  onSelectCard: (cardId: string) => void;
}

const ACTOR_CATEGORIES: Array<{
  value: ActivityActorCategory | "all";
  label: string;
}> = [
  { value: "all", label: "All actors" },
  { value: "user", label: "User" },
  { value: "agent", label: "Agent" },
  { value: "system", label: "System" },
];

function actorChipClass(category: ActivityActorCategory): string {
  switch (category) {
    case "user":
      return "chip-blue";
    case "agent":
      return "chip-violet";
    case "system":
      return "chip-slate";
  }
}

export function ActivityTimelineTab({
  board,
  onSelectCard,
}: ActivityTimelineTabProps) {
  const [actorCategory, setActorCategory] = useState<
    ActivityActorCategory | "all"
  >("all");
  const [eventType, setEventType] = useState<ActivityEventType | "all">("all");
  const [cardId, setCardId] = useState<string | "all">("all");
  const [search, setSearch] = useState("");

  const cardById = useMemo(() => {
    const map = new Map<string, string>();
    for (const card of board.cards) {
      map.set(card.id, card.title);
    }
    return map;
  }, [board.cards]);

  const filteredEvents = useMemo(
    () =>
      filterActivityEvents(board.activityEvents, {
        actorCategory,
        eventType,
        cardId,
        search,
      }),
    [board.activityEvents, actorCategory, eventType, cardId, search],
  );

  const hasActiveFilter =
    actorCategory !== "all" ||
    eventType !== "all" ||
    cardId !== "all" ||
    search.trim().length > 0;

  const resetFilters = () => {
    setActorCategory("all");
    setEventType("all");
    setCardId("all");
    setSearch("");
  };

  return (
    <section className="kg-section">
      <div className="kg-section-head">
        <h2 className="kg-section-title">Activity Timeline</h2>
        <div className="kg-card-moves">
          <span className="kg-section-meta">
            {filteredEvents.length} / {board.activityEvents.length} events
          </span>
          {hasActiveFilter && (
            <button
              type="button"
              className="kg-btn kg-btn-sm"
              onClick={resetFilters}
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      <div className="kg-glass kg-timeline-filters">
        <div
          className="kg-filter-pills"
          role="tablist"
          aria-label="Filter by actor"
        >
          {ACTOR_CATEGORIES.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={actorCategory === item.value}
              className={`kg-filter-pill ${actorCategory === item.value ? "active" : ""}`}
              onClick={() => setActorCategory(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="kg-timeline-selects">
          <select
            aria-label="Filter by event type"
            className="kg-input kg-input-sm"
            value={eventType}
            onChange={(e) =>
              setEventType(e.target.value as ActivityEventType | "all")
            }
          >
            <option value="all">All event types</option>
            {ActivityEventTypeSchema.options.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by card"
            className="kg-input kg-input-sm"
            value={cardId}
            onChange={(e) => setCardId(e.target.value)}
          >
            <option value="all">All cards</option>
            <option value="__none__">Project-wide (no card)</option>
            {board.cards.map((card) => (
              <option key={card.id} value={card.id}>
                {card.id} — {card.title}
              </option>
            ))}
          </select>

          <input
            type="search"
            aria-label="Search activity events"
            className="kg-input kg-input-sm"
            placeholder="Search actor, payload, card…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {filteredEvents.length === 0 ? (
        <div className="kg-glass kg-center-state">
          {board.activityEvents.length === 0
            ? "No activity events recorded yet."
            : "No events match the current filters."}
        </div>
      ) : (
        <div className="kg-section">
          {filteredEvents.map((evt) => {
            const category = classifyActivityActor(evt.actor);
            const cardTitle = evt.cardId ? cardById.get(evt.cardId) : undefined;
            const payloadEntries = Object.entries(evt.payload);

            return (
              <article key={evt.id} className="kg-glass kg-timeline-row">
                <div className="kg-card-top">
                  <div className="kg-card-badges">
                    <span className={`chip ${actorChipClass(category)}`}>
                      {category}: {evt.actor}
                    </span>
                    <span className="chip chip-mono chip-teal">
                      {evt.eventType}
                    </span>
                    {evt.cardId && (
                      <button
                        type="button"
                        disabled={!cardTitle}
                        className="kg-link-btn"
                        onClick={() => cardTitle && onSelectCard(evt.cardId!)}
                      >
                        {evt.cardId}
                        {cardTitle ? `: ${cardTitle}` : ""}
                      </button>
                    )}
                  </div>
                  <span className="kg-section-meta">
                    {formatRelativeTime(evt.createdAt)}
                  </span>
                </div>

                {payloadEntries.length > 0 && (
                  <div className="kg-timeline-payload kg-muted">
                    {payloadEntries.map(([key, value]) => (
                      <span key={key} className="chip chip-mono chip-slate">
                        {key}: {String(value)}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
