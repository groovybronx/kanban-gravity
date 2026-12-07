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

async function writeExclusiveBackup(
  backupPath: string,
  content: string,
): Promise<void> {
  try {
    await fs.writeFile(backupPath, content, { encoding: "utf8", flag: "wx" });
  } catch (err) {
    if (isErrnoException(err) && err.code === "EEXIST") {
      return;
    }
    throw err;
  }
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
    await writeExclusiveBackup(path.join(dataDir, "boards.v1.bak.json"), raw);
    const migrated = migrateV1ToV2(validatedV1.data);
    await writeExclusiveBackup(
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

  await writeExclusiveBackup(path.join(dataDir, "boards.v2.bak.json"), raw);
  return validated.data;
}
