import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  createDefaultCardFields,
  createPresetColumns,
  createSeedStore,
  deriveKeyPrefix,
  inferColumnRole,
  inferTaskStatusFromColumnId,
} from "../shared/defaults.js";
import { formatCardId } from "../shared/template.js";
import { writeRotatedBackup } from "./migrations/jsonToSqlite.js";
import { moveTaskCardInBoard } from "./services/taskStageTransition.js";
import {
  ActionRunSchema,
  BoardSchema,
  ColumnSchema,
  KanbanStoreSchema,
  KanbanStoreV1Schema,
  type ActionRun,
  type Board,
  type BoardPreset,
  type BoardSummary,
  type Card,
  type CardPriority,
  type ChecklistItem,
  type Column,
  type KanbanStoreData,
  type KanbanStoreV1Data,
  type KanbanViewPayload,
} from "../shared/types.js";
import type {
  ConditionalUpdateResult,
  StoreRepository,
} from "./repositories/StoreRepository.js";

export class KanbanStoreError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "KanbanStoreError";
    this.code = code;
  }
}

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

export interface CreateCardInput {
  boardId?: string;
  columnId?: string;
  title: string;
  description?: string;
  priority?: CardPriority;
  tags?: string[];
  linkedFiles?: string[];
  checklist?: ChecklistItem[];
  notes?: string;
}

export interface UpdateCardInput {
  boardId?: string;
  cardId: string;
  title?: string;
  description?: string;
  priority?: CardPriority;
  tags?: string[];
  linkedFiles?: string[];
  checklist?: ChecklistItem[];
  notes?: string;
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

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && "code" in err;
}

function toBoardSummary(board: Board): BoardSummary {
  return {
    id: board.id,
    name: board.name,
    description: board.description,
    workspacePath: board.workspacePath,
    columnCount: board.columns.length,
    cardCount: board.cards.length,
    updatedAt: board.updatedAt,
  };
}

function normalizeColumnOrders(columns: Column[]): Column[] {
  return [...columns]
    .sort((a, b) => a.order - b.order)
    .map((column, idx) => ({ ...column, order: idx }));
}

function normalizeCardOrders(cards: Card[], columnId: string): void {
  const columnCards = cards
    .filter((card) => card.columnId === columnId)
    .sort((a, b) => a.order - b.order);
  columnCards.forEach((card, index) => {
    card.order = index;
  });
}

export function migrateV1ToV2(v1: KanbanStoreV1Data): KanbanStoreData {
  return {
    version: 2,
    activeBoardId: v1.activeBoardId,
    boards: v1.boards.map((board) => ({
      ...board,
      status: "active",
      cards: board.cards.map((card) =>
        createDefaultCardFields({
          ...card,
          type: "task",
          taskStatus: inferTaskStatusFromColumnId(card.columnId),
        }),
      ),
      messages: [],
      pendingInstructions: [],
      decisions: [],
      agentRuns: [],
      activityEvents: [],
    })),
  };
}

export class KanbanStore implements StoreRepository {
  private readonly dataDir: string;
  private readonly filePath: string;
  private readonly v1BackupPath: string;
  private readonly lockFilePath: string;
  private readonly backend?: StoreRepository;
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDir: string, backend?: StoreRepository) {
    this.dataDir = path.resolve(dataDir);
    this.filePath = path.join(this.dataDir, "boards.json");
    this.v1BackupPath = path.join(this.dataDir, "boards.v1.bak.json");
    this.lockFilePath = path.join(this.dataDir, "boards.json.lock");
    this.backend = backend;
  }

  public getFilePath(): string {
    return this.filePath;
  }

  public async read(): Promise<KanbanStoreData> {
    if (this.backend) {
      return this.backend.read();
    }
    return this.enqueue(() => this.readOrSeed());
  }

  public async update<T>(
    mutator: (data: KanbanStoreData) => T | Promise<T>,
  ): Promise<T> {
    if (this.backend) {
      return this.backend.update(mutator);
    }
    return this.enqueue(async () => {
      const data = await this.readOrSeed();
      const result = await mutator(data);
      await this.writeAtomically(data);
      return result;
    });
  }

  public async updateIfChanged<T>(
    mutator: (
      data: KanbanStoreData,
    ) => ConditionalUpdateResult<T> | Promise<ConditionalUpdateResult<T>>,
  ): Promise<T> {
    if (this.backend?.updateIfChanged) {
      return this.backend.updateIfChanged(mutator);
    }
    if (this.backend) {
      return this.backend.update(async (data) => (await mutator(data)).value);
    }
    return this.enqueue(async () => {
      const data = await this.readOrSeed();
      const result = await mutator(data);
      if (result.changed) {
        await this.writeAtomically(data);
      }
      return result.value;
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const runWithFileLock = async (): Promise<T> => {
      const release = await this.acquireFileLock();
      try {
        return await operation();
      } finally {
        await release();
      }
    };
    const result = this.queue.then(runWithFileLock, runWithFileLock);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async acquireFileLock(): Promise<() => Promise<void>> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const deadline = Date.now() + 10_000;
    const staleMs = 15_000;
    while (true) {
      try {
        const handle = await fs.open(this.lockFilePath, "wx");
        await handle.writeFile(`${process.pid}:${Date.now()}\n`, "utf8");
        await handle.close();
        return async () => {
          await fs.unlink(this.lockFilePath).catch(() => {});
        };
      } catch (err) {
        if (!isErrnoException(err) || err.code !== "EEXIST") {
          throw err;
        }
        try {
          const stats = await fs.stat(this.lockFilePath);
          if (Date.now() - stats.mtimeMs > staleMs) {
            await fs.unlink(this.lockFilePath).catch(() => {});
            continue;
          }
        } catch {
          // Lock file was removed concurrently; retry immediately.
          continue;
        }
        if (Date.now() >= deadline) {
          throw new KanbanStoreError(
            "LOCK_TIMEOUT",
            `Timed out waiting for store lock "${this.lockFilePath}".`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
    }
  }

  private async readOrSeed(): Promise<KanbanStoreData> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw);
      } catch (parseErr) {
        const message =
          parseErr instanceof Error ? parseErr.message : String(parseErr);
        throw new KanbanStoreError(
          "CORRUPT_STORE",
          `Kanban data file "${this.filePath}" contains invalid JSON (${message}). Fix or back up this file before retrying.`,
        );
      }

      const isV1 =
        typeof parsedJson === "object" &&
        parsedJson !== null &&
        "version" in parsedJson &&
        parsedJson.version === 1;

      if (isV1) {
        const validatedV1 = KanbanStoreV1Schema.safeParse(parsedJson);
        if (!validatedV1.success) {
          throw new KanbanStoreError(
            "INVALID_SCHEMA",
            `Kanban v1 data file "${this.filePath}" failed schema validation: ${validatedV1.error.issues
              .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
              .join("; ")}`,
          );
        }
        await this.writeBackupIfMissing(raw);
        const migrated = migrateV1ToV2(validatedV1.data);
        await this.writeAtomically(migrated);
        return migrated;
      }

      const validated = KanbanStoreSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new KanbanStoreError(
          "INVALID_SCHEMA",
          `Kanban data file "${this.filePath}" failed schema validation: ${validated.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; ")}`,
        );
      }
      return validated.data;
    } catch (err) {
      if (isErrnoException(err) && err.code === "ENOENT") {
        const seeded = createSeedStore();
        await this.writeAtomically(seeded);
        return seeded;
      }
      throw err;
    }
  }

  private async writeBackupIfMissing(rawV1Json: string): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await writeRotatedBackup(this.v1BackupPath, rawV1Json);
  }

  private async writeAtomically(data: KanbanStoreData): Promise<void> {
    const validated = KanbanStoreSchema.parse(data);
    await fs.mkdir(this.dataDir, { recursive: true });
    const tempFile = path.join(
      this.dataDir,
      `boards.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`,
    );
    const serialized = `${JSON.stringify(validated, null, 2)}\n`;
    try {
      const handle = await fs.open(tempFile, "w");
      try {
        await handle.writeFile(serialized, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await fs.rename(tempFile, this.filePath);
          break;
        } catch (err) {
          if (
            attempt < 2 &&
            isErrnoException(err) &&
            (err.code === "EPERM" || err.code === "EBUSY")
          ) {
            await new Promise((resolve) => setTimeout(resolve, 25));
            continue;
          }
          throw err;
        }
      }
    } finally {
      await fs.unlink(tempFile).catch(() => {});
    }
  }

  public resolveBoard(data: KanbanStoreData, boardId?: string): Board {
    const targetId = boardId ?? data.activeBoardId;
    const found = data.boards.find((board) => board.id === targetId);
    if (!found) {
      throw new KanbanStoreError(
        "BOARD_NOT_FOUND",
        `Board "${targetId}" does not exist.`,
      );
    }
    return found;
  }

  private buildViewPayload(
    data: KanbanStoreData,
    board: Board,
  ): KanbanViewPayload {
    return {
      activeBoardId: board.id,
      boards: data.boards.map(toBoardSummary),
      board: {
        ...board,
        columns: normalizeColumnOrders(board.columns),
      },
    };
  }

  public async getViewPayload(boardId?: string): Promise<KanbanViewPayload> {
    const data = await this.read();
    const board = this.resolveBoard(data, boardId);
    return this.buildViewPayload(data, board);
  }

  public async listBoards(): Promise<{
    activeBoardId: string;
    boards: BoardSummary[];
  }> {
    const data = await this.read();
    return {
      activeBoardId: data.activeBoardId,
      boards: data.boards.map(toBoardSummary),
    };
  }

  public async getBoard(boardId?: string): Promise<Board> {
    const data = await this.read();
    return this.resolveBoard(data, boardId);
  }

  public async createBoard(
    input: CreateBoardInput,
  ): Promise<KanbanViewPayload> {
    return this.update((data) => {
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
      return this.buildViewPayload(data, newBoard);
    });
  }

  public async updateBoard(
    input: UpdateBoardInput,
  ): Promise<KanbanViewPayload> {
    return this.update((data) => {
      const board = this.resolveBoard(data, input.boardId);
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
      return this.buildViewPayload(data, board);
    });
  }

  public async deleteBoard(boardId: string): Promise<KanbanViewPayload> {
    return this.update((data) => {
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
      const active = this.resolveBoard(data, data.activeBoardId);
      return this.buildViewPayload(data, active);
    });
  }

  public async saveColumns(
    boardId: string | undefined,
    columns: Column[],
  ): Promise<KanbanViewPayload> {
    return this.update((data) => {
      const board = this.resolveBoard(data, boardId);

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
      return this.buildViewPayload(data, board);
    });
  }

  public async createCard(
    input: CreateCardInput,
  ): Promise<{ card: Card; view: KanbanViewPayload }> {
    return this.update((data) => {
      const board = this.resolveBoard(data, input.boardId);
      const sortedColumns = normalizeColumnOrders(board.columns);
      const targetColumn = input.columnId
        ? sortedColumns.find((col) => col.id === input.columnId)
        : sortedColumns[0];

      if (!targetColumn) {
        throw new KanbanStoreError(
          "COLUMN_NOT_FOUND",
          `Column "${input.columnId ?? "default"}" not found in board "${board.name}".`,
        );
      }

      const trimmedTitle = input.title.trim();
      if (!trimmedTitle) {
        throw new KanbanStoreError(
          "INVALID_INPUT",
          "Card title cannot be empty.",
        );
      }

      const now = new Date().toISOString();
      const existingInColumn = board.cards.filter(
        (c) => c.columnId === targetColumn.id,
      );
      const cardId = formatCardId(board.keyPrefix, board.nextCardNumber);
      board.nextCardNumber += 1;

      const card: Card = createDefaultCardFields({
        id: cardId,
        type: "task",
        columnId: targetColumn.id,
        order: existingInColumn.length,
        title: trimmedTitle,
        description: input.description?.trim() ?? "",
        priority: input.priority ?? "medium",
        tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
        linkedFiles: (input.linkedFiles ?? [])
          .map((f) => f.trim())
          .filter(Boolean),
        checklist: input.checklist ?? [],
        notes: input.notes?.trim() ?? "",
        createdAt: now,
        updatedAt: now,
      });

      board.cards.push(card);
      board.updatedAt = now;
      return { card, view: this.buildViewPayload(data, board) };
    });
  }

  public async updateCard(
    input: UpdateCardInput,
  ): Promise<{ card: Card; view: KanbanViewPayload }> {
    return this.update((data) => {
      const board = this.resolveBoard(data, input.boardId);
      const card = board.cards.find((c) => c.id === input.cardId);
      if (!card) {
        throw new KanbanStoreError(
          "CARD_NOT_FOUND",
          `Card "${input.cardId}" not found in board "${board.name}".`,
        );
      }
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

      const now = new Date().toISOString();
      card.updatedAt = now;
      board.updatedAt = now;
      return { card, view: this.buildViewPayload(data, board) };
    });
  }

  public async moveCard(
    input: MoveCardInput,
  ): Promise<{ card: Card; view: KanbanViewPayload }> {
    return this.update((data) => {
      const board = this.resolveBoard(data, input.boardId);
      const card = board.cards.find((c) => c.id === input.cardId);
      if (!card) {
        throw new KanbanStoreError(
          "CARD_NOT_FOUND",
          `Card "${input.cardId}" not found in board "${board.name}".`,
        );
      }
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

      return { card, view: this.buildViewPayload(data, board) };
    });
  }

  public async deleteCard(
    boardId: string | undefined,
    cardId: string,
  ): Promise<KanbanViewPayload> {
    return this.update((data) => {
      const board = this.resolveBoard(data, boardId);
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
      return this.buildViewPayload(data, board);
    });
  }

  public async recordActionRun(
    input: RecordActionRunInput,
  ): Promise<{ run: ActionRun; view: KanbanViewPayload }> {
    return this.update((data) => {
      const board = this.resolveBoard(data, input.boardId);
      const card = board.cards.find((c) => c.id === input.cardId);
      if (!card) {
        throw new KanbanStoreError(
          "CARD_NOT_FOUND",
          `Card "${input.cardId}" not found in board "${board.name}".`,
        );
      }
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
              card.blocked = true;
              card.blockerReason = `${failurePrefix} ${input.summary}`.slice(
                0,
                1000,
              );
            } else if (
              input.status === "success" &&
              card.blocked &&
              card.blockerReason?.startsWith(failurePrefix)
            ) {
              card.blocked = false;
              card.blockerReason = null;
            }
          }
        }
        card.updatedAt = now;
      }

      board.activityEvents.unshift({
        id: `evt-${crypto.randomBytes(6).toString("hex")}`,
        projectId: board.id,
        cardId: card.id,
        eventType: "CardUpdated",
        actor: input.actionKind === "agent_prompt" ? "user" : "system",
        payload: {
          actionId: run.id,
          actionKind: input.actionKind,
          actionLabel: input.actionLabel,
          status: input.status,
        },
        createdAt: now,
      });
      if (board.activityEvents.length > 1000) {
        board.activityEvents.length = 1000;
      }

      board.updatedAt = now;
      return { run, view: this.buildViewPayload(data, board) };
    });
  }
}
