import fs from "node:fs/promises";
import path from "node:path";
import { inferTaskStatusFromColumnId } from "../shared/defaults.js";
import {
  KanbanStoreSchema,
  KanbanStoreV1Schema,
  type KanbanStoreData,
  type KanbanStoreV1Data,
} from "../shared/types.js";
import { createDefaultCardFields } from "./seedDefaults.js";

export class KanbanStoreError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "KanbanStoreError";
    this.code = code;
  }
}

export function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return typeof err === "object" && err !== null && "code" in err;
}

/**
 * Verify that `dirPath` exists and is a directory, returning its resolved path.
 */
export async function assertDirectoryExists(dirPath: string): Promise<string> {
  const resolved = path.resolve(dirPath);
  let stats: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stats = await fs.stat(resolved);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new KanbanStoreError(
      "INVALID_WORKSPACE_PATH",
      `Workspace path "${resolved}" is not accessible (${detail}).`,
    );
  }
  if (!stats.isDirectory()) {
    throw new KanbanStoreError(
      "INVALID_WORKSPACE_PATH",
      `Workspace path "${resolved}" is not a directory.`,
    );
  }
  return resolved;
}

function buildRotatedBackupPath(backupPath: string, suffix: string): string {
  const dir = path.dirname(backupPath);
  const ext = path.extname(backupPath);
  const base = path.basename(backupPath, ext);
  return path.join(dir, `${base}.${suffix}${ext}`);
}

/**
 * Retry a filesystem operation with timestamped path suffixes whenever it
 * encounters `EEXIST`, up to `maxAttempts`.
 */
export async function withTimestampedRetry<T>(
  buildPath: (suffix: string) => string,
  operation: (targetPath: string) => Promise<T>,
  errorLabel: string,
  maxAttempts = 1000,
): Promise<T> {
  const timestamp = Date.now();
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const suffix = attempt === 0 ? `${timestamp}` : `${timestamp}.${attempt}`;
    const candidatePath = buildPath(suffix);
    try {
      return await operation(candidatePath);
    } catch (err) {
      if (isErrnoException(err) && err.code === "EEXIST") {
        continue;
      }
      throw err;
    }
  }

  throw new KanbanStoreError(
    "IO_ERROR",
    `Unable to ${errorLabel} after ${maxAttempts} attempts.`,
  );
}

/**
 * Writes `content` to `backupPath` without overwriting any existing file.
 * If `backupPath` already exists (`EEXIST`), rotates to a unique timestamped
 * sibling file and returns the path that was written.
 */
export async function writeRotatedBackup(
  backupPath: string,
  content: string,
): Promise<string> {
  try {
    await fs.writeFile(backupPath, content, { encoding: "utf8", flag: "wx" });
    return backupPath;
  } catch (err) {
    if (!isErrnoException(err) || err.code !== "EEXIST") {
      throw err;
    }
  }

  return withTimestampedRetry(
    (suffix) => buildRotatedBackupPath(backupPath, suffix),
    async (rotatedPath) => {
      await fs.writeFile(rotatedPath, content, {
        encoding: "utf8",
        flag: "wx",
      });
      return rotatedPath;
    },
    `create rotated backup for "${backupPath}"`,
  );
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

export interface LoadAndMigrateJsonOptions {
  backupV2OnRead?: boolean;
  onV1Migrated?: (migrated: KanbanStoreData) => Promise<void>;
  errorContext?: string;
}

/**
 * Loads `filePath` (v1 or v2 JSON), writes non-destructive `.bak` snapshots on
 * migration/import, and returns validated V2 `KanbanStoreData`.
 * Returns `null` if `filePath` does not exist (`ENOENT`).
 */
export async function loadAndMigrateJsonStore(
  filePath: string,
  dataDir: string,
  options: LoadAndMigrateJsonOptions = {},
): Promise<KanbanStoreData | null> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (err) {
    if (isErrnoException(err) && err.code === "ENOENT") {
      return null;
    }
    throw err;
  }

  const suffix = options.errorContext ? ` ${options.errorContext}` : "";
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (parseErr) {
    const message =
      parseErr instanceof Error ? parseErr.message : String(parseErr);
    throw new KanbanStoreError(
      "CORRUPT_STORE",
      `Kanban data file "${filePath}" contains invalid JSON (${message}).${suffix}`,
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
        `Kanban v1 data file "${filePath}" failed schema validation: ${validatedV1.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`,
      );
    }
    await fs.mkdir(dataDir, { recursive: true });
    await writeRotatedBackup(path.join(dataDir, "boards.v1.bak.json"), raw);
    const migrated = migrateV1ToV2(validatedV1.data);
    if (options.backupV2OnRead) {
      await writeRotatedBackup(
        path.join(dataDir, "boards.v2.bak.json"),
        `${JSON.stringify(migrated, null, 2)}\n`,
      );
    }
    if (options.onV1Migrated) {
      await options.onV1Migrated(migrated);
    }
    return migrated;
  }

  const validated = KanbanStoreSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new KanbanStoreError(
      "INVALID_SCHEMA",
      `Kanban data file "${filePath}" failed schema validation: ${validated.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`,
    );
  }

  if (options.backupV2OnRead) {
    await fs.mkdir(dataDir, { recursive: true });
    await writeRotatedBackup(path.join(dataDir, "boards.v2.bak.json"), raw);
  }
  return validated.data;
}
