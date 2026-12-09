import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { inferTaskStatusFromColumnId } from "../shared/defaults.js";
import {
  buildViewPayload,
  createDefaultCardFields,
  createSeedStore,
  toBoardSummary,
} from "./seedDefaults.js";
import { writeRotatedBackup } from "./migrations/jsonToSqlite.js";
import {
  KanbanStoreSchema,
  KanbanStoreV1Schema,
  type Board,
  type BoardSummary,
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

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && "code" in err;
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
        await fs.mkdir(this.dataDir, { recursive: true });
        await writeRotatedBackup(this.v1BackupPath, raw);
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

  public async getViewPayload(boardId?: string): Promise<KanbanViewPayload> {
    const data = await this.read();
    const board = this.resolveBoard(data, boardId);
    return buildViewPayload(data, board);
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
}
