import crypto from "node:crypto";
import {
  MAX_MESSAGES,
  MAX_PENDING_INSTRUCTIONS,
  type Board,
  type Message,
  type MessageAuthorType,
  type PendingInstruction,
  type PrimitiveMetadata,
} from "../../shared/types.js";
import { isPendingInstruction } from "../../shared/notifications.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import { KanbanStoreError } from "../storageUtils.js";
import type { ActivityService } from "./ActivityService.js";
import { findCardOrThrow } from "./cardDomainHelpers.js";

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

function findInstructionOrThrow(
  board: Board,
  instructionId: string,
  options?: { forbidAcknowledgedAction?: string },
): PendingInstruction {
  const ins = board.pendingInstructions.find(
    (item) => item.id === instructionId,
  );
  if (!ins) {
    throw new KanbanStoreError(
      "INSTRUCTION_NOT_FOUND",
      `Pending instruction "${instructionId}" not found.`,
    );
  }
  if (options?.forbidAcknowledgedAction && ins.status === "acknowledged") {
    throw new KanbanStoreError(
      "INVALID_STATE",
      `Instruction "${instructionId}" is already acknowledged and cannot be ${options.forbidAcknowledgedAction}.`,
    );
  }
  return ins;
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
        findCardOrThrow(board, input.cardId);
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
        findCardOrThrow(board, input.taskId);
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
    // Agent pickup: uncertain sends must not be handed to the model automatically.
    return board.pendingInstructions.filter((ins) =>
      isPendingInstruction(ins, {
        includeDelivered,
        includeFailed: true,
        includeSending: false,
        includeDeliveryUnknown: false,
      }),
    );
  }

  public async markSending(
    boardId: string | undefined,
    instructionId: string,
    options: { allowResendUnknown?: boolean } = {},
  ): Promise<PendingInstruction> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const ins = findInstructionOrThrow(board, instructionId, {
        forbidAcknowledgedAction: "sent",
      });
      if (ins.status === "delivered") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Instruction "${instructionId}" is already delivered and cannot be resent.`,
        );
      }
      if (ins.status === "sending") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Instruction "${instructionId}" is already in sending state.`,
        );
      }
      if (ins.status === "delivery_unknown" && !options.allowResendUnknown) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Instruction "${instructionId}" has uncertain delivery status (delivery_unknown). Explicit human resend confirmation is required.`,
        );
      }
      const now = new Date().toISOString();
      const previousStatus = ins.status;
      ins.status = "sending";
      ins.lastAttemptAt = now;
      ins.nextRetryAt = null;
      ins.error = null;
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: ins.taskId,
          eventType: "InstructionSending",
          actor: options.allowResendUnknown ? "user" : "bridge",
          payload: {
            instructionId: ins.id,
            previousStatus,
            ...(options.allowResendUnknown ? { explicitResend: true } : {}),
          },
        },
        now,
      );

      return ins;
    });
  }

  public async markDelivered(
    boardId: string | undefined,
    instructionId: string,
  ): Promise<PendingInstruction> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const ins = findInstructionOrThrow(board, instructionId, {
        forbidAcknowledgedAction: "marked delivered",
      });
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

  public async markDeliveryUnknown(
    boardId: string | undefined,
    instructionId: string,
    error: string,
  ): Promise<PendingInstruction> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const ins = findInstructionOrThrow(board, instructionId, {
        forbidAcknowledgedAction: "marked delivery_unknown",
      });
      if (ins.status === "delivered") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Instruction "${instructionId}" is already delivered.`,
        );
      }
      const now = new Date().toISOString();
      const trimmedError = (
        error.trim() || "Delivery outcome uncertain."
      ).slice(0, 2000);
      ins.status = "delivery_unknown";
      ins.retryCount += 1;
      ins.lastAttemptAt = now;
      ins.nextRetryAt = null;
      ins.error = trimmedError;
      board.updatedAt = now;

      console.warn(
        JSON.stringify({
          event: "instruction_delivery_unknown",
          boardId: board.id,
          instructionId: ins.id,
          retryCount: ins.retryCount,
        }),
      );

      this.activity.appendEvent(
        board,
        {
          cardId: ins.taskId,
          eventType: "InstructionDeliveryUnknown",
          actor: "bridge",
          payload: {
            instructionId: ins.id,
            retryCount: ins.retryCount,
            error: trimmedError,
          },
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
      const ins = findInstructionOrThrow(board, instructionId);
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
      const ins = findInstructionOrThrow(board, instructionId, {
        forbidAcknowledgedAction: "marked failed",
      });
      if (ins.status === "delivered") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Instruction "${instructionId}" is already delivered and cannot be marked failed.`,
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

      console.warn(
        JSON.stringify({
          event: "instruction_delivery_failed",
          boardId: board.id,
          instructionId: ins.id,
          retryCount: ins.retryCount,
        }),
      );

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
