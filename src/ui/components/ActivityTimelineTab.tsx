import { type CSSProperties, useEffect, useMemo, useState } from "react";
import {
  type ActivityActorCategory,
  type ActivityCardScope,
  classifyActivityActor,
  filterActivityEvents,
} from "../../shared/activity.js";
import {
  type ActivityEventType,
  ActivityEventTypeSchema,
  type Board,
} from "../../shared/types.js";
import { formatRelativeTime, STAGE_COLORS } from "../theme.js";

export type ActivitySource = "events" | "actions";

export interface ActivityTimelineTabProps {
  board: Board;
  initialSource?: ActivitySource;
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

const SELECT_ALL_CARDS = "mode:all";
const SELECT_PROJECT_WIDE = "mode:project_wide";
const CARD_VALUE_PREFIX = "card:";

function parseCardSelection(value: string): {
  cardScope: ActivityCardScope;
  cardId?: string;
} {
  if (value === SELECT_PROJECT_WIDE) {
    return { cardScope: "project_wide" };
  }
  if (value.startsWith(CARD_VALUE_PREFIX)) {
    return {
      cardScope: "card",
      cardId: value.slice(CARD_VALUE_PREFIX.length),
    };
  }
  return { cardScope: "all" };
}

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
  initialSource = "events",
  onSelectCard,
}: ActivityTimelineTabProps) {
  const [source, setSource] = useState<ActivitySource>(initialSource);
  const [actorCategory, setActorCategory] = useState<
    ActivityActorCategory | "all"
  >("all");
  const [eventType, setEventType] = useState<ActivityEventType | "all">("all");
  const [cardSelection, setCardSelection] = useState<string>(SELECT_ALL_CARDS);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setSource(initialSource);
  }, [initialSource]);

  const cardById = useMemo(() => {
    const map = new Map<string, string>();
    for (const card of board.cards) {
      map.set(card.id, card.title);
    }
    return map;
  }, [board.cards]);

  const cardOptions = useMemo(() => {
    const options: Array<{ id: string; label: string }> = board.cards.map(
      (card) => ({
        id: card.id,
        label: `${card.id} — ${card.title}`,
      }),
    );
    const seen = new Set(options.map((opt) => opt.id));
    for (const evt of board.activityEvents) {
      if (evt.cardId && !seen.has(evt.cardId)) {
        seen.add(evt.cardId);
        options.push({
          id: evt.cardId,
          label: `${evt.cardId} (deleted)`,
        });
      }
    }
    return options;
  }, [board.cards, board.activityEvents]);

  const parsedCardFilter = useMemo(
    () => parseCardSelection(cardSelection),
    [cardSelection],
  );

  const filteredEvents = useMemo(
    () =>
      filterActivityEvents(board.activityEvents, {
        actorCategory,
        eventType,
        cardScope: parsedCardFilter.cardScope,
        cardId: parsedCardFilter.cardId,
        search,
      }),
    [board.activityEvents, actorCategory, eventType, parsedCardFilter, search],
  );

  const hasActiveFilter =
    actorCategory !== "all" ||
    eventType !== "all" ||
    cardSelection !== SELECT_ALL_CARDS ||
    search.trim().length > 0;

  const resetFilters = () => {
    setActorCategory("all");
    setEventType("all");
    setCardSelection(SELECT_ALL_CARDS);
    setSearch("");
  };

  return (
    <section className="kg-section">
      <div className="kg-section-head">
        <div className="kg-card-badges">
          <h2 className="kg-section-title">
            {source === "actions"
              ? "Action execution log"
              : "Activity Timeline"}
          </h2>
          <div
            className="kg-filter-pills"
            role="tablist"
            aria-label="Activity source"
          >
            <button
              type="button"
              role="tab"
              aria-selected={source === "events"}
              className={`kg-filter-pill ${source === "events" ? "active" : ""}`}
              onClick={() => setSource("events")}
            >
              Timeline ({board.activityEvents.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={source === "actions"}
              className={`kg-filter-pill ${source === "actions" ? "active" : ""}`}
              onClick={() => setSource("actions")}
            >
              Action runs ({board.actionHistory.length})
            </button>
          </div>
        </div>
        <div className="kg-card-moves">
          <span className="kg-section-meta">
            {source === "actions"
              ? `${board.actionHistory.length} runs`
              : `${filteredEvents.length} / ${board.activityEvents.length} events`}
          </span>
          {source === "events" && hasActiveFilter && (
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

      {source === "actions" ? (
        board.actionHistory.length === 0 ? (
          <div className="kg-glass kg-center-state">
            No actions executed yet. Trigger a stage action button on any card
            to see Agent dispatches and Shell outputs here.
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
        )
      ) : (
        <>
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
                value={cardSelection}
                onChange={(e) => setCardSelection(e.target.value)}
              >
                <option value={SELECT_ALL_CARDS}>All cards</option>
                <option value={SELECT_PROJECT_WIDE}>
                  Project-wide (no card)
                </option>
                {cardOptions.map((opt) => (
                  <option key={opt.id} value={`${CARD_VALUE_PREFIX}${opt.id}`}>
                    {opt.label}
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
                const category = classifyActivityActor(
                  evt.actor,
                  evt.eventType,
                );
                const cardTitle = evt.cardId
                  ? cardById.get(evt.cardId)
                  : undefined;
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
                        {evt.cardId &&
                          (cardTitle !== undefined ? (
                            <button
                              type="button"
                              className="kg-link-btn"
                              onClick={() => onSelectCard(evt.cardId!)}
                            >
                              {evt.cardId}: {cardTitle}
                            </button>
                          ) : (
                            <span className="chip chip-mono chip-slate">
                              {evt.cardId} (deleted)
                            </span>
                          ))}
                      </div>
                      <span className="kg-section-meta">
                        {formatRelativeTime(evt.createdAt)}
                      </span>
                    </div>

                    {payloadEntries.length > 0 && (
                      <div className="kg-timeline-payload kg-muted">
                        {payloadEntries.map(([key, value]) => (
                          <span
                            key={key}
                            className="chip chip-mono chip-slate kg-timeline-payload-chip"
                          >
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
        </>
      )}
    </section>
  );
}
