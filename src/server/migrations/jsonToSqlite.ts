import fs from "node:fs/promises";
import path from "node:path";
import {
  KanbanStoreSchema,
  KanbanStoreV1Schema,
  type KanbanStoreData,
} from "../../shared/types.js";
import { KanbanStoreError, migrateV1ToV2 } from "../store.js";

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return typeof err === "object" && err !== null && "code" in err;
}

function buildRotatedBackupPath(
  backupPath: string,
  timestamp: number,
  attempt: number,
): string {
  const dir = path.dirname(backupPath);
  const ext = path.extname(backupPath);
  const base = path.basename(backupPath, ext);
  const suffix = attempt === 0 ? `${timestamp}` : `${timestamp}.${attempt}`;
  return path.join(dir, `${base}.${suffix}${ext}`);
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

  const timestamp = Date.now();
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const rotatedPath = buildRotatedBackupPath(backupPath, timestamp, attempt);
    try {
      await fs.writeFile(rotatedPath, content, {
        encoding: "utf8",
        flag: "wx",
      });
      return rotatedPath;
    } catch (err) {
      if (isErrnoException(err) && err.code === "EEXIST") {
        continue;
      }
      throw err;
    }
  }

  throw new KanbanStoreError(
    "IO_ERROR",
    `Unable to create rotated backup for "${backupPath}" after 1000 attempts.`,
  );
}

/**
 * Archives `boards.json` after a successful SQLite migration `COMMIT` so
 * subsequent startups or `--storage=json` switches do not treat stale JSON
 * as unmigrated data. Never overwrites an existing archive file.
 */
export async function markJsonMigratedToSqlite(
  dataDir: string,
): Promise<string | null> {
  const jsonPath = path.join(dataDir, "boards.json");
  try {
    await fs.access(jsonPath);
  } catch (err) {
    if (isErrnoException(err) && err.code === "ENOENT") {
      return null;
    }
    throw err;
  }

  const timestamp = Date.now();
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const suffix = attempt === 0 ? `${timestamp}` : `${timestamp}.${attempt}`;
    const archivePath = path.join(dataDir, `boards.migrated.${suffix}.json`);
    try {
      await fs.link(jsonPath, archivePath);
      await fs.unlink(jsonPath);
      return archivePath;
    } catch (err) {
      if (!isErrnoException(err)) {
        throw err;
      }
      if (err.code === "EEXIST") {
        continue;
      }
      if (err.code === "ENOENT") {
        return null;
      }
      if (err.code === "EXDEV" || err.code === "EPERM") {
        try {
          await fs.access(archivePath);
          continue;
        } catch (accessErr) {
          if (isErrnoException(accessErr) && accessErr.code === "ENOENT") {
            await fs.rename(jsonPath, archivePath);
            return archivePath;
          }
          throw accessErr;
        }
      }
      throw err;
    }
  }

  throw new KanbanStoreError(
    "IO_ERROR",
    `Unable to archive migrated JSON file "${jsonPath}" after 1000 attempts.`,
  );
}

/**
 * Loads `boards.json` (v1 or v2) from `dataDir`, writes non-destructive `.bak`
 * snapshots, and returns validated V2 `KanbanStoreData` ready for SQLite import.
 * Returns `null` if `boards.json` does not exist.
 */
export async function loadJsonForSqliteMigration(
  dataDir: string,
): Promise<KanbanStoreData | null> {
  const jsonPath = path.join(dataDir, "boards.json");
  let raw: string;
  try {
    raw = await fs.readFile(jsonPath, "utf8");
  } catch (err) {
    if (isErrnoException(err) && err.code === "ENOENT") {
      return null;
    }
    throw err;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (parseErr) {
    const message =
      parseErr instanceof Error ? parseErr.message : String(parseErr);
    throw new KanbanStoreError(
      "CORRUPT_STORE",
      `Kanban JSON file "${jsonPath}" contains invalid JSON (${message}). Fix or back up this file before migrating to SQLite.`,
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
        `Kanban v1 data file "${jsonPath}" failed schema validation: ${validatedV1.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`,
      );
    }
    await writeRotatedBackup(path.join(dataDir, "boards.v1.bak.json"), raw);
    const migrated = migrateV1ToV2(validatedV1.data);
    await writeRotatedBackup(
      path.join(dataDir, "boards.v2.bak.json"),
      `${JSON.stringify(migrated, null, 2)}\n`,
    );
    return migrated;
  }

  const validated = KanbanStoreSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new KanbanStoreError(
      "INVALID_SCHEMA",
      `Kanban data file "${jsonPath}" failed schema validation: ${validated.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`,
    );
  }

  await writeRotatedBackup(path.join(dataDir, "boards.v2.bak.json"), raw);
  return validated.data;
}
