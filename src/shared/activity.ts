import type { ActivityEvent, ActivityEventType } from "./types.js";

export type ActivityActorCategory = "user" | "agent" | "system";
export type ActivityCardScope = "all" | "project_wide" | "card";

export interface ActivityEventFilter {
  actorCategory?: ActivityActorCategory | "all";
  actor?: string;
  eventType?: ActivityEventType | "all";
  cardScope?: ActivityCardScope;
  cardId?: string;
  search?: string;
}

const SYSTEM_ACTORS = new Set(["", "system", "bridge", "scheduler", "cron"]);
const AGENT_EVENT_TYPES = new Set<ActivityEventType>([
  "AgentRunStarted",
  "AgentRunCompleted",
  "AgentRunFailed",
  "AgentRunBlocked",
]);

/**
 * Classify an `ActivityEvent` actor (with optional `eventType` context) into a normalized category.
 */
export function classifyActivityActor(
  actor: string,
  eventType?: ActivityEventType,
): ActivityActorCategory {
  if (eventType && AGENT_EVENT_TYPES.has(eventType)) {
    return "agent";
  }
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
 * Filter `ActivityEvent` records by actor category, exact actor, event type, card scope, and search text.
 */
export function filterActivityEvents(
  events: readonly ActivityEvent[],
  filter: ActivityEventFilter,
): ActivityEvent[] {
  const actorCategory = filter.actorCategory ?? "all";
  const exactActor = filter.actor?.trim().toLowerCase();
  const eventType = filter.eventType ?? "all";
  const cardScope: ActivityCardScope =
    filter.cardScope ?? (filter.cardId !== undefined ? "card" : "all");
  const search = filter.search?.trim().toLowerCase() ?? "";

  return events.filter((evt) => {
    if (
      actorCategory !== "all" &&
      classifyActivityActor(evt.actor, evt.eventType) !== actorCategory
    ) {
      return false;
    }
    if (exactActor && evt.actor.trim().toLowerCase() !== exactActor) {
      return false;
    }
    if (eventType !== "all" && evt.eventType !== eventType) {
      return false;
    }
    if (cardScope === "project_wide") {
      if (evt.cardId !== null) return false;
    } else if (cardScope === "card") {
      if (evt.cardId !== filter.cardId) return false;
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
