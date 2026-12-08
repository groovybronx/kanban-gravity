import type { ActivityEvent, ActivityEventType } from "./types.js";

export type ActivityActorCategory = "user" | "agent" | "system";

export interface ActivityEventFilter {
  actorCategory?: ActivityActorCategory | "all";
  actor?: string;
  eventType?: ActivityEventType | "all";
  cardId?: string | "all";
  search?: string;
}

const SYSTEM_ACTORS = new Set(["", "system", "bridge", "scheduler", "cron"]);

/**
 * Classify a free-form `ActivityEvent.actor` string into a normalized category.
 */
export function classifyActivityActor(actor: string): ActivityActorCategory {
  const normalized = actor.trim().toLowerCase();
  if (SYSTEM_ACTORS.has(normalized)) {
    return "system";
  }
  if (
    normalized === "agent" ||
    normalized.startsWith("agent:") ||
    normalized.startsWith("agent-") ||
    normalized === "subagent" ||
    normalized === "mcp"
  ) {
    return "agent";
  }
  return "user";
}

/**
 * Filter `ActivityEvent` records by actor category, exact actor, event type, card, and search text.
 */
export function filterActivityEvents(
  events: readonly ActivityEvent[],
  filter: ActivityEventFilter,
): ActivityEvent[] {
  const actorCategory = filter.actorCategory ?? "all";
  const exactActor = filter.actor?.trim().toLowerCase();
  const eventType = filter.eventType ?? "all";
  const cardId = filter.cardId ?? "all";
  const search = filter.search?.trim().toLowerCase() ?? "";

  return events.filter((evt) => {
    if (
      actorCategory !== "all" &&
      classifyActivityActor(evt.actor) !== actorCategory
    ) {
      return false;
    }
    if (exactActor && evt.actor.trim().toLowerCase() !== exactActor) {
      return false;
    }
    if (eventType !== "all" && evt.eventType !== eventType) {
      return false;
    }
    if (cardId !== "all") {
      if (cardId === "__none__") {
        if (evt.cardId !== null) return false;
      } else if (evt.cardId !== cardId) {
        return false;
      }
    }
    if (search) {
      const payloadText = JSON.stringify(evt.payload).toLowerCase();
      const haystack =
        `${evt.eventType} ${evt.actor} ${evt.cardId ?? ""} ${payloadText}`.toLowerCase();
      if (!haystack.includes(search)) {
        return false;
      }
    }
    return true;
  });
}
