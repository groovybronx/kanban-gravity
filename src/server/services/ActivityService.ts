import crypto from "node:crypto";
import {
  type ActivityActorCategory,
  filterActivityEvents,
} from "../../shared/activity.js";
import type {
  ActivityEvent,
  ActivityEventType,
  Board,
  PrimitiveMetadata,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";

const MAX_ACTIVITY_EVENTS = 1000;

export interface RecordEventInput {
  boardId?: string;
  cardId?: string | null;
  eventType: ActivityEventType;
  actor: string;
  payload?: PrimitiveMetadata;
}

export class ActivityService {
  private readonly repo: StoreRepository;

  constructor(repo: StoreRepository) {
    this.repo = repo;
  }

  /**
   * Append an `ActivityEvent` to a board inside an existing `repo.update` transaction.
   */
  public appendEvent(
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

  /**
   * Record an `ActivityEvent` in its own atomic transaction.
   */
  public async recordEvent(input: RecordEventInput): Promise<ActivityEvent> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const now = new Date().toISOString();
      const event = this.appendEvent(board, input, now);
      board.updatedAt = now;
      return event;
    });
  }

  /**
   * List recent `ActivityEvent` entries for a board with optional filters.
   */
  public async listEvents(
    boardId?: string,
    options?: {
      cardId?: string;
      actor?: string;
      actorCategory?: ActivityActorCategory;
      eventType?: ActivityEventType;
      limit?: number;
    },
  ): Promise<ActivityEvent[]> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);
    const filtered = filterActivityEvents(board.activityEvents, {
      cardScope: options?.cardId !== undefined ? "card" : "all",
      cardId: options?.cardId,
      actor: options?.actor,
      actorCategory: options?.actorCategory ?? "all",
      eventType: options?.eventType ?? "all",
    });
    const limit = options?.limit ?? 100;
    return filtered.slice(0, Math.max(1, limit));
  }
}
