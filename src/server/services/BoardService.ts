import crypto from "node:crypto";
import { inferColumnRole } from "../../shared/defaults.js";
import {
  isActiveAgentRun,
  isPendingInstruction,
} from "../../shared/notifications.js";
import {
  BoardSchema,
  ColumnSchema,
  type Board,
  type BoardPreset,
  type BoardSummary,
  type Column,
  type KanbanViewPayload,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import {
  buildViewPayload,
  createPresetColumns,
  deriveKeyPrefix,
  toBoardSummary,
} from "../seedDefaults.js";
import { KanbanStoreError } from "../storageUtils.js";

export interface CreateBoardInput {
  name: string;
  description?: string;
  workspacePath?: string | null;
  keyPrefix?: string;
  preset?: BoardPreset;
}

export interface UpdateBoardInput {
  boardId: string;
  name?: string;
  description?: string;
  workspacePath?: string | null;
  keyPrefix?: string;
}

export class BoardService {
  private readonly repo: StoreRepository;

  constructor(repo: StoreRepository) {
    this.repo = repo;
  }

  public async listBoards(): Promise<{
    activeBoardId: string;
    boards: BoardSummary[];
  }> {
    const data = await this.repo.read();
    return {
      activeBoardId: data.activeBoardId,
      boards: data.boards.map(toBoardSummary),
    };
  }

  public async getBoard(boardId?: string): Promise<Board> {
    const data = await this.repo.read();
    return this.repo.resolveBoard(data, boardId);
  }

  public async getViewPayload(boardId?: string): Promise<KanbanViewPayload> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);
    return buildViewPayload(data, board);
  }

  public async createBoard(
    input: CreateBoardInput,
  ): Promise<KanbanViewPayload> {
    return this.repo.update((data) => {
      const now = new Date().toISOString();
      const trimmedName = input.name.trim();
      if (!trimmedName) {
        throw new KanbanStoreError(
          "INVALID_INPUT",
          "Board name cannot be empty.",
        );
      }

      const prefix = (input.keyPrefix?.trim() || deriveKeyPrefix(trimmedName))
        .slice(0, 8)
        .toUpperCase();
      const newBoard: Board = BoardSchema.parse({
        id: `board-${crypto.randomBytes(4).toString("hex")}`,
        name: trimmedName,
        description: input.description?.trim() ?? "",
        workspacePath: input.workspacePath?.trim()
          ? input.workspacePath.trim()
          : null,
        keyPrefix: prefix,
        nextCardNumber: 1,
        columns: createPresetColumns(input.preset),
        cards: [],
        actionHistory: [],
        createdAt: now,
        updatedAt: now,
      });

      data.boards.push(newBoard);
      data.activeBoardId = newBoard.id;
      return buildViewPayload(data, newBoard);
    });
  }

  public async updateBoard(
    input: UpdateBoardInput,
  ): Promise<KanbanViewPayload> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      if (input.name !== undefined) {
        const trimmed = input.name.trim();
        if (!trimmed) {
          throw new KanbanStoreError(
            "INVALID_INPUT",
            "Board name cannot be empty.",
          );
        }
        board.name = trimmed;
      }
      if (input.description !== undefined) {
        board.description = input.description.trim();
      }
      if (input.workspacePath !== undefined) {
        board.workspacePath =
          input.workspacePath && input.workspacePath.trim().length > 0
            ? input.workspacePath.trim()
            : null;
      }
      if (input.keyPrefix !== undefined) {
        const trimmedPrefix = input.keyPrefix.trim().toUpperCase();
        if (!trimmedPrefix) {
          throw new KanbanStoreError(
            "INVALID_INPUT",
            "Key prefix cannot be empty.",
          );
        }
        board.keyPrefix = trimmedPrefix.slice(0, 8);
      }
      board.updatedAt = new Date().toISOString();
      return buildViewPayload(data, board);
    });
  }

  public async deleteBoard(boardId: string): Promise<KanbanViewPayload> {
    return this.repo.update((data) => {
      if (data.boards.length <= 1) {
        throw new KanbanStoreError(
          "LAST_BOARD",
          "Cannot delete the last remaining board. Create another board first.",
        );
      }
      const index = data.boards.findIndex((b) => b.id === boardId);
      if (index === -1) {
        throw new KanbanStoreError(
          "BOARD_NOT_FOUND",
          `Board "${boardId}" does not exist.`,
        );
      }
      data.boards.splice(index, 1);
      const nextBoard = data.boards[0];
      if (!nextBoard) {
        throw new KanbanStoreError(
          "INTERNAL",
          "No fallback board available after deletion.",
        );
      }
      if (data.activeBoardId === boardId) {
        data.activeBoardId = nextBoard.id;
      }
      const active = this.repo.resolveBoard(data, data.activeBoardId);
      return buildViewPayload(data, active);
    });
  }

  public async saveColumns(
    boardId: string | undefined,
    columns: Column[],
  ): Promise<KanbanViewPayload> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);

      if (columns.length === 0) {
        throw new KanbanStoreError(
          "INVALID_INPUT",
          "A board must have at least one column.",
        );
      }

      const validatedColumns = columns.map((col, idx) =>
        ColumnSchema.parse({
          ...col,
          role: inferColumnRole(col),
          order: idx,
        }),
      );
      const uniqueIds = new Set(validatedColumns.map((col) => col.id));
      if (uniqueIds.size !== validatedColumns.length) {
        throw new KanbanStoreError(
          "DUPLICATE_COLUMN_ID",
          "Column IDs must be unique.",
        );
      }

      const orphanedCards = board.cards.filter(
        (card) => !uniqueIds.has(card.columnId),
      );
      if (orphanedCards.length > 0) {
        const orphanIds = orphanedCards.map((c) => c.id).join(", ");
        throw new KanbanStoreError(
          "COLUMN_NOT_EMPTY",
          `Cannot remove a column that still contains cards (${orphanIds}). Move or delete those cards first.`,
        );
      }

      board.columns = validatedColumns;
      board.updatedAt = new Date().toISOString();
      return buildViewPayload(data, board);
    });
  }

  public async getOverview(boardId?: string) {
    const board = await this.getBoard(boardId);
    const activeCards = board.cards.filter((c) => !c.archivedAt);
    const ideas = activeCards.filter((c) => c.type === "idea");
    const notes = activeCards.filter((c) => c.type === "note");
    const tasks = activeCards.filter((c) => c.type === "task");
    const blockedTasks = tasks.filter((c) => c.blocked);
    const activeRuns = board.agentRuns.filter((r) =>
      isActiveAgentRun(r, { includeBlocked: false }),
    );
    const pendingInstructions = board.pendingInstructions.filter((ins) =>
      isPendingInstruction(ins),
    );
    const proposedDecisions = board.decisions.filter(
      (d) => d.status === "proposed",
    );
    const approvedDecisions = board.decisions.filter(
      (d) => d.status === "approved",
    );

    const pipeline = board.columns.map((col) => ({
      columnId: col.id,
      title: col.title,
      count: tasks.filter((c) => c.columnId === col.id).length,
    }));

    return {
      project: {
        id: board.id,
        name: board.name,
        description: board.description,
        status: board.status,
        workspacePath: board.workspacePath,
        updatedAt: board.updatedAt,
      },
      counts: {
        totalCards: activeCards.length,
        ideas: ideas.length,
        notes: notes.length,
        tasks: tasks.length,
        archivedCards: board.cards.length - activeCards.length,
        blockedTasks: blockedTasks.length,
        activeAgentRuns: activeRuns.length,
        pendingInstructions: pendingInstructions.length,
        proposedDecisions: proposedDecisions.length,
        approvedDecisions: approvedDecisions.length,
      },
      pipeline,
      activeRuns,
      blockedCards: blockedTasks,
      recentActivity: board.activityEvents.slice(0, 10),
    };
  }
}
