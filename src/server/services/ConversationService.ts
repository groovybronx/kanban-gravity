import crypto from "node:crypto";
import type {
  Message,
  MessageAuthorType,
  PendingInstruction,
  PrimitiveMetadata,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import { KanbanStoreError } from "../store.js";
import type { ActivityService } from "./ActivityService.js";

const MAX_MESSAGES = 1000;
const MAX_PENDING_INSTRUCTIONS = 500;
const INSTRUCTION_BASE_RETRY_MS = 30_000;
const INSTRUCTION_MAX_RETRY_MS = 15 * 60_000;

/**
 * Compute the next retry timestamp using capped exponential backoff.
 */
export function computeInstructionNextRetryAt(
  retryCount: number,
  nowMs: number,
): string {
  const exponent = Math.max(0, retryCount - 1);
  const delayMs = Math.min(
    INSTRUCTION_BASE_RETRY_MS * Math.pow(2, exponent),
    INSTRUCTION_MAX_RETRY_MS,
  );
  return new Date(nowMs + delayMs).toISOString();
}

export interface AddMessageInput {
  boardId?: string;
  cardId?: string | null;
  conversationId?: string;
  authorType: MessageAuthorType;
  content: string;
  metadata?: PrimitiveMetadata;
}

export interface QueueInstructionInput {
  boardId?: string;
  taskId?: string | null;
  conversationId?: string | null;
  content: string;
  actor?: string;
}

export class ConversationService {
  private readonly repo: StoreRepository;
  private readonly activity: ActivityService;

  constructor(repo: StoreRepository, activity: ActivityService) {
    this.repo = repo;
    this.activity = activity;
  }

  public async addMessage(input: AddMessageInput): Promise<Message> {
    const trimmed = input.content.trim();
    if (!trimmed) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        "Message content cannot be empty.",
      );
    }

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      if (input.cardId) {
        const cardExists = board.cards.some((c) => c.id === input.cardId);
        if (!cardExists) {
          throw new KanbanStoreError(
            "CARD_NOT_FOUND",
            `Card "${input.cardId}" not found in board "${board.name}".`,
          );
        }
      }

      const now = new Date().toISOString();
      const conversationId =
        input.conversationId?.trim() || input.cardId || "general";
      const message: Message = {
        id: `msg-${crypto.randomBytes(6).toString("hex")}`,
        projectId: board.id,
        cardId: input.cardId ?? null,
        conversationId,
        authorType: input.authorType,
        content: trimmed,
        metadata: input.metadata,
        createdAt: now,
      };

      board.messages.push(message);
      if (board.messages.length > MAX_MESSAGES) {
        board.messages.splice(0, board.messages.length - MAX_MESSAGES);
      }
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: message.cardId,
          eventType: "MessageAdded",
          actor: input.authorType,
          payload: { conversationId: message.conversationId },
        },
        now,
      );

      return message;
    });
  }

  public async getConversation(
    boardId?: string,
    options?: { cardId?: string; conversationId?: string },
  ): Promise<Message[]> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);

    return board.messages.filter((msg) => {
      if (options?.cardId && msg.cardId !== options.cardId) {
        return false;
      }
      if (
        options?.conversationId &&
        msg.conversationId !== options.conversationId
      ) {
        return false;
      }
      return true;
    });
  }

  public async queueInstruction(
    input: QueueInstructionInput,
  ): Promise<PendingInstruction> {
    const trimmed = input.content.trim();
    if (!trimmed) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        "Instruction content cannot be empty.",
      );
    }

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      if (input.taskId) {
        const card = board.cards.find((c) => c.id === input.taskId);
        if (!card) {
          throw new KanbanStoreError(
            "CARD_NOT_FOUND",
            `Task "${input.taskId}" not found in board "${board.name}".`,
          );
        }
      }
      const now = new Date().toISOString();
      const instruction: PendingInstruction = {
        id: `ins-${crypto.randomBytes(6).toString("hex")}`,
        projectId: board.id,
        taskId: input.taskId ?? null,
        conversationId: input.conversationId ?? null,
        content: trimmed,
        status: "queued",
        createdAt: now,
        deliveredAt: null,
        acknowledgedAt: null,
        retryCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        error: null,
      };

      board.pendingInstructions.push(instruction);
      if (board.pendingInstructions.length > MAX_PENDING_INSTRUCTIONS) {
        board.pendingInstructions.splice(
          0,
          board.pendingInstructions.length - MAX_PENDING_INSTRUCTIONS,
        );
      }
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: instruction.taskId,
          eventType: "InstructionQueued",
          actor: input.actor ?? "user",
          payload: { instructionId: instruction.id },
        },
        now,
      );

      return instruction;
    });
  }

  public async getPendingInstructions(
    boardId?: string,
    includeDelivered: boolean = true,
  ): Promise<PendingInstruction[]> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);
    return board.pendingInstructions.filter((ins) => {
      if (ins.status === "queued" || ins.status === "failed") {
        return true;
      }
      return includeDelivered && ins.status === "delivered";
    });
  }

  public async markDelivered(
    boardId: string | undefined,
    instructionId: string,
  ): Promise<PendingInstruction> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const ins = board.pendingInstructions.find(
        (item) => item.id === instructionId,
      );
      if (!ins) {
        throw new KanbanStoreError(
          "INSTRUCTION_NOT_FOUND",
          `Pending instruction "${instructionId}" not found.`,
        );
      }
      if (ins.status === "acknowledged") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Instruction "${instructionId}" is already acknowledged and cannot be marked delivered.`,
        );
      }
      const now = new Date().toISOString();
      ins.status = "delivered";
      ins.deliveredAt = now;
      ins.lastAttemptAt = now;
      ins.nextRetryAt = null;
      ins.error = null;
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: ins.taskId,
          eventType: "InstructionDelivered",
          actor: "bridge",
          payload: { instructionId: ins.id },
        },
        now,
      );

      return ins;
    });
  }

  public async acknowledgeInstruction(
    boardId: string | undefined,
    instructionId: string,
    actor: string = "agent",
  ): Promise<PendingInstruction> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const ins = board.pendingInstructions.find(
        (item) => item.id === instructionId,
      );
      if (!ins) {
        throw new KanbanStoreError(
          "INSTRUCTION_NOT_FOUND",
          `Pending instruction "${instructionId}" not found.`,
        );
      }
      if (ins.status === "acknowledged") {
        return ins;
      }
      const now = new Date().toISOString();
      ins.status = "acknowledged";
      ins.acknowledgedAt = now;
      if (!ins.deliveredAt) {
        ins.deliveredAt = now;
      }
      if (!ins.lastAttemptAt) {
        ins.lastAttemptAt = now;
      }
      ins.nextRetryAt = null;
      ins.error = null;
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: ins.taskId,
          eventType: "InstructionAcknowledged",
          actor,
          payload: { instructionId: ins.id },
        },
        now,
      );

      return ins;
    });
  }

  public async failInstruction(
    boardId: string | undefined,
    instructionId: string,
    error: string,
  ): Promise<PendingInstruction> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const ins = board.pendingInstructions.find(
        (item) => item.id === instructionId,
      );
      if (!ins) {
        throw new KanbanStoreError(
          "INSTRUCTION_NOT_FOUND",
          `Pending instruction "${instructionId}" not found.`,
        );
      }
      if (ins.status === "acknowledged") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Instruction "${instructionId}" is already acknowledged and cannot be marked failed.`,
        );
      }
      const now = new Date().toISOString();
      ins.status = "failed";
      ins.retryCount += 1;
      ins.lastAttemptAt = now;
      ins.nextRetryAt = computeInstructionNextRetryAt(
        ins.retryCount,
        Date.parse(now),
      );
      ins.error = (error.trim() || "Delivery failed").slice(0, 2000);
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: ins.taskId,
          eventType: "InstructionFailed",
          actor: "bridge",
          payload: {
            instructionId: ins.id,
            retryCount: ins.retryCount,
            nextRetryAt: ins.nextRetryAt,
          },
        },
        now,
      );

      return ins;
    });
  }
}
