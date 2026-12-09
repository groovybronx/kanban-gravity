import crypto from "node:crypto";
import {
  inferTaskStatusFromColumn,
  normalizeCardOrders,
} from "../../shared/defaults.js";
import { buildViewPayload, createDefaultCardFields } from "../seedDefaults.js";
import { formatCardId } from "../../shared/template.js";
import {
  ActionRunSchema,
  type ActionRun,
  type Board,
  type CardPriority,
  type CardType,
  type ChecklistItem,
  type IdeaStatus,
  type KanbanViewPayload,
  type NoteStatus,
  type ProjectCard,
  type TaskStatus,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import { KanbanStoreError } from "../storageUtils.js";
import type { ActivityService } from "./ActivityService.js";
import {
  sanitizeLinkedFiles,
  setCardBlockedState,
} from "./cardDomainHelpers.js";
import { moveTaskCardInBoard } from "./taskStageTransition.js";

export interface CreateTypedCardInput {
  boardId?: string;
  type: CardType;
  title: string;
  content?: string;
  description?: string;
  columnId?: string;
  priority?: CardPriority;
  tags?: string[];
  category?: string | null;
  linkedFiles?: string[];
  linkedCardIds?: string[];
  checklist?: ChecklistItem[];
  notes?: string;
  pinned?: boolean;
  favorite?: boolean;
  acceptanceCriteria?: string;
  actor?: string;
}

export interface SearchCardsInput {
  boardId?: string;
  type?: CardType;
  query?: string;
  tags?: string[];
  category?: string;
  includeArchived?: boolean;
  pinnedOnly?: boolean;
  blockedOnly?: boolean;
}

export interface ConvertIdeaTaskSpec {
  title: string;
  description?: string;
  columnId?: string;
  priority?: CardPriority;
  tags?: string[];
  acceptanceCriteria?: string;
}

export interface ConvertIdeaToTasksInput {
  boardId?: string;
  ideaId: string;
  tasks: ConvertIdeaTaskSpec[];
  actor?: string;
}

export interface UpdateTypedCardInput {
  boardId?: string;
  cardId: string;
  title?: string;
  description?: string;
  priority?: CardPriority;
  tags?: string[];
  category?: string | null;
  linkedFiles?: string[];
  checklist?: ChecklistItem[];
  notes?: string;
  ideaStatus?: IdeaStatus;
  explorationNotes?: string;
  noteStatus?: NoteStatus;
  pinned?: boolean;
  favorite?: boolean;
  taskStatus?: TaskStatus;
  blocked?: boolean;
  blockerReason?: string | null;
  restore?: boolean;
  acceptanceCriteria?: string;
  assignee?: string | null;
  actor?: string;
}

export interface MoveCardInput {
  boardId?: string;
  cardId: string;
  targetColumnId: string;
  targetOrder?: number;
  actor?: string;
}

export interface RecordActionRunInput {
  boardId?: string;
  cardId: string;
  columnId: string;
  columnTitle: string;
  actionKind: "agent_prompt" | "shell_command";
  actionLabel: string;
  status: "dispatched" | "success" | "failed";
  summary: string;
  output?: string;
  exitCode?: number | null;
  conversationId?: string | null;
}

const MAX_ACTION_HISTORY = 200;

function findCardOrThrow(board: Board, cardId: string): ProjectCard {
  const card = board.cards.find((c) => c.id === cardId);
  if (!card) {
    throw new KanbanStoreError(
      "CARD_NOT_FOUND",
      `Card "${cardId}" not found in board "${board.name}".`,
    );
  }
  return card;
}

export class CardService {
  private readonly repo: StoreRepository;
  private readonly activity: ActivityService;

  constructor(repo: StoreRepository, activity: ActivityService) {
    this.repo = repo;
    this.activity = activity;
  }

  public async getCard(
    boardId: string | undefined,
    cardId: string,
  ): Promise<{ board: Board; card: ProjectCard }> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);
    const card = findCardOrThrow(board, cardId);
    return { board, card };
  }

  public async createCard(
    input: CreateTypedCardInput,
  ): Promise<{ board: Board; card: ProjectCard; view: KanbanViewPayload }> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const trimmedTitle = input.title.trim();
      if (!trimmedTitle) {
        throw new KanbanStoreError(
          "INVALID_INPUT",
          "Card title cannot be empty.",
        );
      }

      const sortedColumns = [...board.columns].sort(
        (a, b) => a.order - b.order,
      );
      const targetColumn = input.columnId
        ? sortedColumns.find((col) => col.id === input.columnId)
        : sortedColumns[0];

      if (!targetColumn) {
        throw new KanbanStoreError(
          "COLUMN_NOT_FOUND",
          `Column "${input.columnId ?? "default"}" not found in board "${board.name}".`,
        );
      }

      const now = new Date().toISOString();
      const cardId = formatCardId(board.keyPrefix, board.nextCardNumber);
      board.nextCardNumber += 1;

      const existingInColumn = board.cards.filter(
        (c) =>
          c.type === "task" && c.columnId === targetColumn.id && !c.archivedAt,
      );

      const card = createDefaultCardFields({
        id: cardId,
        type: input.type,
        columnId: targetColumn.id,
        order: input.type === "task" ? existingInColumn.length : 0,
        title: trimmedTitle,
        description: (input.content ?? input.description ?? "").trim(),
        priority: input.priority ?? "medium",
        tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
        category: input.category?.trim() || null,
        linkedFiles: sanitizeLinkedFiles(input.linkedFiles ?? []).files,
        linkedCardIds: (input.linkedCardIds ?? [])
          .map((id) => id.trim())
          .filter(Boolean),
        checklist: input.checklist ?? [],
        notes: input.notes?.trim() ?? "",
        pinned: input.pinned ?? false,
        favorite: input.favorite ?? false,
        acceptanceCriteria: input.acceptanceCriteria?.trim() ?? "",
        taskStatus: inferTaskStatusFromColumn(targetColumn),
        createdAt: now,
        updatedAt: now,
      });

      board.cards.push(card);
      board.updatedAt = now;
      this.activity.appendEvent(
        board,
        {
          cardId: card.id,
          eventType: "CardCreated",
          actor: input.actor ?? "user",
          payload: { type: card.type, title: card.title },
        },
        now,
      );

      return { board, card, view: buildViewPayload(data, board) };
    });
  }

  public async updateCard(input: UpdateTypedCardInput): Promise<ProjectCard> {
    const { card } = await this.updateCardWithView(input);
    return card;
  }

  public async updateCardWithView(
    input: UpdateTypedCardInput,
  ): Promise<{ card: ProjectCard; view: KanbanViewPayload }> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const card = findCardOrThrow(board, input.cardId);

      if (input.title !== undefined) {
        const trimmed = input.title.trim();
        if (!trimmed) {
          throw new KanbanStoreError(
            "INVALID_INPUT",
            "Card title cannot be empty.",
          );
        }
        card.title = trimmed;
      }
      if (input.description !== undefined) {
        card.description = input.description;
      }
      if (input.priority !== undefined) {
        card.priority = input.priority;
      }
      if (input.tags !== undefined) {
        card.tags = input.tags.map((t) => t.trim()).filter(Boolean);
      }
      if (input.category !== undefined) {
        card.category = input.category?.trim() || null;
      }
      if (input.linkedFiles !== undefined) {
        card.linkedFiles = input.linkedFiles
          .map((f) => f.trim())
          .filter(Boolean);
      }
      if (input.checklist !== undefined) {
        card.checklist = input.checklist;
      }
      if (input.notes !== undefined) {
        card.notes = input.notes;
      }
      if (input.ideaStatus !== undefined) {
        card.ideaStatus = input.ideaStatus;
      }
      if (input.explorationNotes !== undefined) {
        card.explorationNotes = input.explorationNotes;
      }
      if (input.noteStatus !== undefined) {
        card.noteStatus = input.noteStatus;
      }
      if (input.pinned !== undefined) {
        card.pinned = input.pinned;
      }
      if (input.favorite !== undefined) {
        card.favorite = input.favorite;
      }
      if (input.taskStatus !== undefined) {
        card.taskStatus = input.taskStatus;
      }
      if (input.blockerReason !== undefined && input.blocked !== false) {
        card.blockerReason = input.blockerReason;
      }
      if (input.blocked !== undefined) {
        setCardBlockedState(board, card, input.blocked, input.blockerReason, {
          requeueBlockedRuns: true,
        });
      }
      if (input.acceptanceCriteria !== undefined) {
        card.acceptanceCriteria = input.acceptanceCriteria;
      }
      if (input.assignee !== undefined) {
        card.assignee = input.assignee?.trim() || null;
      }
      if (input.restore) {
        card.archivedAt = null;
        if (card.type === "idea" && card.ideaStatus === "archived") {
          card.ideaStatus = "inbox";
        } else if (card.type === "note" && card.noteStatus === "archived") {
          card.noteStatus = "active";
        }
      }

      const now = new Date().toISOString();
      card.updatedAt = now;
      board.updatedAt = now;
      this.activity.appendEvent(
        board,
        {
          cardId: card.id,
          eventType: "CardUpdated",
          actor: input.actor ?? "user",
          payload: { type: card.type },
        },
        now,
      );

      return { card, view: buildViewPayload(data, board) };
    });
  }

  public async moveCard(
    input: MoveCardInput,
  ): Promise<{ card: ProjectCard; view: KanbanViewPayload }> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const card = findCardOrThrow(board, input.cardId);
      if (card.type !== "task") {
        throw new KanbanStoreError(
          "INVALID_CARD_TYPE",
          `Only task cards can be moved across Kanban columns (got "${card.type}").`,
        );
      }
      if (card.archivedAt !== null) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Archived task "${card.id}" cannot be moved.`,
        );
      }

      const targetColumn = board.columns.find(
        (col) => col.id === input.targetColumnId,
      );
      if (!targetColumn) {
        throw new KanbanStoreError(
          "COLUMN_NOT_FOUND",
          `Column "${input.targetColumnId}" not found in board "${board.name}".`,
        );
      }

      const now = new Date().toISOString();
      moveTaskCardInBoard(board, card, targetColumn, {
        targetOrder: input.targetOrder,
        actor: input.actor ?? "user",
        now,
      });

      return { card, view: buildViewPayload(data, board) };
    });
  }

  public async deleteCard(
    boardId: string | undefined,
    cardId: string,
  ): Promise<KanbanViewPayload> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const index = board.cards.findIndex((c) => c.id === cardId);
      if (index === -1) {
        throw new KanbanStoreError(
          "CARD_NOT_FOUND",
          `Card "${cardId}" not found in board "${board.name}".`,
        );
      }
      const removed = board.cards[index];
      board.cards.splice(index, 1);
      for (const remaining of board.cards) {
        if (remaining.linkedCardIds.includes(cardId)) {
          remaining.linkedCardIds = remaining.linkedCardIds.filter(
            (id) => id !== cardId,
          );
        }
      }
      if (removed) {
        normalizeCardOrders(board.cards, removed.columnId);
      }
      board.updatedAt = new Date().toISOString();
      return buildViewPayload(data, board);
    });
  }

  public async recordActionRun(
    input: RecordActionRunInput,
  ): Promise<{ run: ActionRun; view: KanbanViewPayload }> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const card = findCardOrThrow(board, input.cardId);
      if (!board.columns.some((col) => col.id === input.columnId)) {
        throw new KanbanStoreError(
          "COLUMN_NOT_FOUND",
          `Column "${input.columnId}" not found in board "${board.name}".`,
        );
      }
      const now = new Date().toISOString();

      const run = ActionRunSchema.parse({
        id: `run-${crypto.randomBytes(4).toString("hex")}`,
        cardId: input.cardId,
        columnId: input.columnId,
        columnTitle: input.columnTitle,
        actionKind: input.actionKind,
        actionLabel: input.actionLabel,
        status: input.status,
        summary: input.summary,
        output: input.output ?? "",
        exitCode: input.exitCode ?? null,
        conversationId: input.conversationId ?? null,
        executedAt: now,
      });

      board.actionHistory.unshift(run);
      if (board.actionHistory.length > MAX_ACTION_HISTORY) {
        board.actionHistory = board.actionHistory.slice(0, MAX_ACTION_HISTORY);
      }

      if (card.archivedAt === null) {
        if (card.type === "idea" && card.ideaStatus === "inbox") {
          card.ideaStatus = "exploring";
        } else if (card.type === "task") {
          if (input.status === "dispatched" && card.taskStatus === "todo") {
            card.taskStatus = "preparing";
          } else if (input.actionKind === "shell_command") {
            const failurePrefix = `${input.actionLabel} failed:`;
            if (input.status === "failed") {
              setCardBlockedState(
                board,
                card,
                true,
                `${failurePrefix} ${input.summary}`,
              );
            } else if (
              input.status === "success" &&
              card.blocked &&
              card.blockerReason?.startsWith(failurePrefix)
            ) {
              setCardBlockedState(board, card, false, null);
            }
          }
        }
        card.updatedAt = now;
      }

      this.activity.appendEvent(
        board,
        {
          cardId: card.id,
          eventType: "CardUpdated",
          actor: input.actionKind === "agent_prompt" ? "user" : "system",
          payload: {
            actionId: run.id,
            actionKind: input.actionKind,
            actionLabel: input.actionLabel,
            status: input.status,
          },
        },
        now,
      );

      board.updatedAt = now;
      return { run, view: buildViewPayload(data, board) };
    });
  }

  public async searchCards(input: SearchCardsInput): Promise<ProjectCard[]> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, input.boardId);
    const query = input.query?.trim().toLowerCase() ?? "";
    const requiredTags = (input.tags ?? []).map((t) => t.toLowerCase());

    return board.cards.filter((card) => {
      if (!input.includeArchived && card.archivedAt !== null) {
        return false;
      }
      if (input.type && card.type !== input.type) {
        return false;
      }
      if (input.pinnedOnly && !card.pinned) {
        return false;
      }
      if (input.blockedOnly && !card.blocked) {
        return false;
      }
      if (
        input.category &&
        (card.category ?? "").toLowerCase() !== input.category.toLowerCase()
      ) {
        return false;
      }
      if (requiredTags.length > 0) {
        const cardTags = new Set(card.tags.map((t) => t.toLowerCase()));
        if (!requiredTags.every((t) => cardTags.has(t))) {
          return false;
        }
      }
      if (query) {
        const haystack = [
          card.id,
          card.title,
          card.description,
          card.notes,
          card.explorationNotes,
          ...card.tags,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }
      return true;
    });
  }

  /**
   * Archive a card instead of deleting it (retention rule).
   */
  public async archiveCard(
    boardId: string | undefined,
    cardId: string,
    actor: string = "user",
  ): Promise<ProjectCard> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const card = findCardOrThrow(board, cardId);
      if (card.archivedAt !== null) {
        return card;
      }
      const now = new Date().toISOString();
      card.archivedAt = now;
      if (card.type === "idea") {
        card.ideaStatus = "archived";
      } else if (card.type === "note") {
        card.noteStatus = "archived";
      }
      card.updatedAt = now;
      board.updatedAt = now;
      this.activity.appendEvent(
        board,
        {
          cardId: card.id,
          eventType: "CardArchived",
          actor,
          payload: { type: card.type },
        },
        now,
      );
      return card;
    });
  }

  /**
   * Link two cards bidirectionally via `linkedCardIds`.
   */
  public async linkCards(
    boardId: string | undefined,
    sourceCardId: string,
    targetCardId: string,
  ): Promise<{ source: ProjectCard; target: ProjectCard }> {
    if (sourceCardId === targetCardId) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        "Cannot link a card to itself.",
      );
    }
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const source = findCardOrThrow(board, sourceCardId);
      const target = findCardOrThrow(board, targetCardId);

      if (!source.linkedCardIds.includes(target.id)) {
        source.linkedCardIds.push(target.id);
      }
      if (!target.linkedCardIds.includes(source.id)) {
        target.linkedCardIds.push(source.id);
      }

      const now = new Date().toISOString();
      source.updatedAt = now;
      target.updatedAt = now;
      board.updatedAt = now;
      return { source, target };
    });
  }

  /**
   * Convert an Idea (or Note) into one or more executable Tasks while preserving
   * the original card intact and linking them via `linkedCardIds`.
   */
  public async convertIdeaToTasks(
    input: ConvertIdeaToTasksInput,
  ): Promise<{ idea: ProjectCard; tasks: ProjectCard[] }> {
    if (input.tasks.length === 0) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        "At least one task specification is required to convert an idea.",
      );
    }

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const idea = findCardOrThrow(board, input.ideaId);
      if (idea.type !== "idea") {
        throw new KanbanStoreError(
          "INVALID_CARD_TYPE",
          `Only idea cards can be converted to tasks (got "${idea.type}").`,
        );
      }
      if (idea.archivedAt !== null) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Archived idea "${idea.id}" cannot be converted.`,
        );
      }
      const sortedColumns = [...board.columns].sort(
        (a, b) => a.order - b.order,
      );
      const defaultColumn = sortedColumns[0];
      if (!defaultColumn) {
        throw new KanbanStoreError(
          "COLUMN_NOT_FOUND",
          `Board "${board.name}" has no columns.`,
        );
      }

      const now = new Date().toISOString();
      const createdTasks: ProjectCard[] = [];

      for (const spec of input.tasks) {
        const trimmedTitle = spec.title.trim();
        if (!trimmedTitle) {
          throw new KanbanStoreError(
            "INVALID_INPUT",
            "Converted task title cannot be empty.",
          );
        }
        const targetColumn = spec.columnId
          ? sortedColumns.find((col) => col.id === spec.columnId)
          : defaultColumn;
        if (!targetColumn) {
          throw new KanbanStoreError(
            "COLUMN_NOT_FOUND",
            `Column "${spec.columnId ?? "default"}" not found in board "${board.name}".`,
          );
        }

        const taskId = formatCardId(board.keyPrefix, board.nextCardNumber);
        board.nextCardNumber += 1;

        const existingInColumn = board.cards.filter(
          (c) =>
            c.type === "task" &&
            c.columnId === targetColumn.id &&
            !c.archivedAt,
        );

        const task = createDefaultCardFields({
          id: taskId,
          type: "task",
          columnId: targetColumn.id,
          order: existingInColumn.length,
          title: trimmedTitle,
          description: spec.description?.trim() ?? idea.description,
          priority: spec.priority ?? idea.priority,
          tags:
            spec.tags !== undefined
              ? spec.tags.map((t) => t.trim()).filter(Boolean)
              : [...idea.tags],
          linkedCardIds: [idea.id],
          linkedFiles: [...idea.linkedFiles],
          acceptanceCriteria: spec.acceptanceCriteria?.trim() ?? "",
          taskStatus: inferTaskStatusFromColumn(targetColumn),
          createdAt: now,
          updatedAt: now,
        });

        board.cards.push(task);
        createdTasks.push(task);
        if (!idea.linkedCardIds.includes(task.id)) {
          idea.linkedCardIds.push(task.id);
        }
      }

      if (idea.type === "idea") {
        idea.ideaStatus = "converted";
      }
      idea.updatedAt = now;
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: idea.id,
          eventType: "CardConverted",
          actor: input.actor ?? "user",
          payload: {
            createdTaskIds: createdTasks.map((t) => t.id).join(","),
            taskCount: createdTasks.length,
          },
        },
        now,
      );

      return { idea, tasks: createdTasks };
    });
  }
}
