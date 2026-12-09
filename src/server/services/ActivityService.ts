import crypto from "node:crypto";
import {
  MAX_ACTIVITY_EVENTS,
  type ActivityEvent,
  type ActivityEventType,
  type Board,
  type PrimitiveMetadata,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";

export interface RecordEventInput {
  boardId?: string;
  cardId?: string | null;
  eventType: ActivityEventType;
  actor: string;
  payload?: PrimitiveMetadata;
}

export class ActivityService {
  constructor(_repo?: StoreRepository) {}

  /**
   * Append an `ActivityEvent` to a board inside an existing `repo.update` transaction.
   */
  public static appendEvent(
    board: Board,
    input: Omit<RecordEventInput, "boardId">,
    nowIso: string = new Date().toISOString(),
  ): ActivityEvent {
    const event: ActivityEvent = {
      id: `evt-${crypto.randomBytes(6).toString("hex")}`,
      projectId: board.id,
      cardId: input.cardId ?? null,
      eventType: input.eventType,
      actor: input.actor.trim() || "system",
      payload: input.payload ?? {},
      createdAt: nowIso,
    };

    board.activityEvents.unshift(event);
    if (board.activityEvents.length > MAX_ACTIVITY_EVENTS) {
      board.activityEvents.length = MAX_ACTIVITY_EVENTS;
    }
    return event;
  }

  public appendEvent(
    board: Board,
    input: Omit<RecordEventInput, "boardId">,
    nowIso: string = new Date().toISOString(),
  ): ActivityEvent {
    return ActivityService.appendEvent(board, input, nowIso);
  }
}
