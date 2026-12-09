import fs from "node:fs/promises";
import path from "node:path";
import type { KanbanStoreData } from "../../shared/types.js";
import {
  isErrnoException,
  loadAndMigrateJsonStore,
  withTimestampedRetry,
  writeRotatedBackup,
} from "../storageUtils.js";

export { writeRotatedBackup };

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

  return withTimestampedRetry<string | null>(
    (suffix) => path.join(dataDir, `boards.migrated.${suffix}.json`),
    async (archivePath) => {
      try {
        await fs.link(jsonPath, archivePath);
        await fs.unlink(jsonPath);
        return archivePath;
      } catch (err) {
        if (!isErrnoException(err)) {
          throw err;
        }
        if (err.code === "ENOENT") {
          return null;
        }
        if (err.code === "EXDEV" || err.code === "EPERM") {
          try {
            await fs.access(archivePath);
            throw Object.assign(new Error("Archive path exists"), {
              code: "EEXIST",
            });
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
    },
    `archive migrated JSON file "${jsonPath}"`,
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
  return loadAndMigrateJsonStore(jsonPath, dataDir, {
    backupV2OnRead: true,
    errorContext: "Fix or back up this file before migrating to SQLite.",
  });
}
