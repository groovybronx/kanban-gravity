# DDD-42 Implementation Plan — SQLite Cold-Start Race, JSON Migration State & Error Surfacing

- **Card:** `DDD-42` (`board-07902eea` / `Plan`)
- **Date:** 2026-12-09
- **Status:** Implemented & Verified

---

## 1. Problem Statement

Three reliability gaps exist in the SQLite storage initialization and JSON-to-SQLite migration path:

1. **Cold-start SQLite race conditions (`SqliteRepository.ensureReady`)**:
   - `PRAGMA busy_timeout = 5000;` is executed _after_ `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;`, leaving WAL mode acquisition unprotected against `SQLITE_BUSY` during concurrent cold starts.
   - Concurrent async calls within the same process can race through `ensureReady()` without promise deduplication.
   - Schema DDL, `ALTER TABLE` migrations, `store_meta` (`active_board_id`) lookup, and initial `writeStoreToDb` seeding are not coordinated atomically, creating a race window between processes.
   - On initialization failure (including `SQLITE_BUSY`), `ensureReady()` destructively calls `fs.unlink` on `kanban.db`, `-wal`, and `-shm` when `!dbExisted`, which can delete a database just created by a concurrent process.
2. **Silent store error coercion**:
   - `parseJsonField` calls `JSON.parse` without catching `SyntaxError`, leaking raw parse errors instead of throwing `KanbanStoreError("CORRUPT_STORE", ...)` with column/field context.
   - `ensureReady()` coerces non-`KanbanStoreError` failures into `CORRUPT_STORE`, masking transient lock (`SQLITE_BUSY`) or filesystem I/O errors.
3. **JSON-to-SQLite migration state & backup rotation (`jsonToSqlite.ts` / `store.ts`)**:
   - `boards.json` remains active in `dataDir` after SQLite migration instead of being archived/marked post-`COMMIT`, risking stale state or accidental re-import if `kanban.db` is recreated.
   - `writeExclusiveBackup` / `writeBackupIfMissing` use `flag: "wx"` and silently return on `EEXIST`, skipping newer backups without rotation.

---

## 2. Scope

### In-Scope

- `SqliteRepository.ensureReady`: pragma ordering (`busy_timeout` first), in-process `initPromise` deduplication, atomic `BEGIN IMMEDIATE` migration/seeding with `active_board_id` re-check, and removal of destructive `fs.unlink(dbPath/-wal/-shm)`.
- Explicit `KanbanStoreError("CORRUPT_STORE", ...)` on malformed JSON columns in `parseJsonField`, plus preserving lock/IO error context in `ensureReady`.
- Non-destructive archival of `boards.json` _after_ SQLite migration `COMMIT` succeeds, and non-destructive `.bak` rotation in `jsonToSqlite.ts` and `store.ts`.
- Unit and concurrency tests in `tests/sqliteRepository.test.ts` and `tests/store.test.ts`.

### Out-of-Scope

- Incremental SQLite diffing (tracked separately).
- MCP tool schema changes or UI changes.

---

## 3. Assumptions & Constraints

- **Node.js ≥ 22.5 (`node:sqlite` / `DatabaseSync`)**: Transactions are synchronous; no `await` (`fs.*`) may be held open inside `BEGIN IMMEDIATE` ... `COMMIT`.
- **Data preservation**: Existing `kanban.db`, `boards.json`, and `boards.*.bak.json` user data must never be overwritten or deleted.

---

## 4. File-by-File Implementation Breakdown

### 4.1 `src/server/repositories/SqliteRepository.ts`

- [x] Add `private initPromise: Promise<DatabaseSync> | null = null;` and deduplicate concurrent in-process calls in `ensureReady()`, clearing `this.initPromise = null` in `finally` on failure.
- [x] Reorder pragmas immediately after `new DatabaseSync(this.dbPath)`:
  1. `PRAGMA busy_timeout = 5000;`
  2. `PRAGMA journal_mode = WAL;`
  3. `PRAGMA foreign_keys = ON;`
- [x] Load/validate `boards.json` (if `store_meta` lacks `active_board_id`) _before_ opening `BEGIN IMMEDIATE`, then inside `BEGIN IMMEDIATE` re-check `active_board_id` before calling `this.writeStoreToDb(db, initialData)` and `COMMIT`.
- [x] Call `markJsonMigratedToSqlite(this.dataDir)` only _after_ `COMMIT` succeeds (when migration came from `boards.json`).
- [x] Remove `fs.unlink(this.dbPath)`, `${this.dbPath}-wal`, and `${this.dbPath}-shm` from the `ensureReady()` `catch` block.
- [x] Update `parseJsonField<T>(raw: unknown, fallback: T, fieldName: string): T` and all 9 call sites (`action_json`, `tags_json`, `linked_files_json`, `checklist_json`, `git_commits_json`, `metadata_json`, `tags_json` on decisions, `touched_files_json`, `payload_json`) to throw `KanbanStoreError("CORRUPT_STORE", ...)` on malformed JSON.
- [x] Preserve lock (`SQLITE_BUSY` → `LOCK_TIMEOUT`) and filesystem I/O error context in `ensureReady()` instead of coercing all errors to `CORRUPT_STORE`.

### 4.2 `src/server/migrations/jsonToSqlite.ts`

- [x] Implement non-destructive `.bak` rotation helper (`writeRotatedBackup(basePath, content)`): write `basePath` with `wx`; on `EEXIST`, write a timestamped/indexed backup (`<name>.<timestamp>.bak.json` / incremented suffix) instead of silently returning.
- [x] Add `markJsonMigratedToSqlite(dataDir: string)` to archive `boards.json` (e.g., rename to `boards.migrated.<timestamp>.json` or non-colliding `.migrated.bak.json`) only after SQLite `COMMIT` succeeds.

### 4.3 `src/server/store.ts`

- [x] Update `writeBackupIfMissing` (or reuse the shared non-destructive backup rotation helper) so `boards.v1.bak.json` rotation never silently drops backups on `EEXIST` and never overwrites existing `.bak` files.

### 4.4 `tests/sqliteRepository.test.ts` & `tests/store.test.ts`

- [x] **Concurrent cold-start test**: launch concurrent `SqliteRepository` initializations on a fresh `dataDir` and on a `dataDir` with `boards.json`; assert a single migration/seed, intact `kanban.db`, and no `unlink` of `.db`/`-wal`/`-shm`.
- [x] **Lock contention test**: simulate `SQLITE_BUSY` during initialization and assert explicit error surfacing (`LOCK_TIMEOUT` / lock error) with `.db`/`-wal`/`-shm` preserved.
- [x] **Corrupt JSON column test**: insert invalid JSON into a JSON column (e.g., `tags_json` or `git_commits_json`) and assert `read()` throws `KanbanStoreError` with `code === "CORRUPT_STORE"` and field context.
- [x] **Post-commit archival & rollback test**: verify `boards.json` is archived after successful SQLite `COMMIT`, and remains untouched if migration fails before `COMMIT`.
- [x] **Backup rotation test (`tests/store.test.ts`)**: verify existing `boards.v1.bak.json` is preserved and rotated non-destructively when a new backup is written.

---

## 5. Risks & Mitigations

| Risk                                                     | Mitigation                                                                                                               |
| :------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| Holding `BEGIN IMMEDIATE` across `await fs.*`            | Load/validate `boards.json` before `BEGIN IMMEDIATE`, then re-check `active_board_id` inside the synchronous transaction |
| Crash between SQLite `COMMIT` and `boards.json` archival | Next startup sees `active_board_id` in `store_meta` and skips `boards.json` import                                       |
| Switching back to `--storage=json` after migration       | Archived `boards.json` remains in `dataDir` under a clear timestamped name; document recovery path if needed             |

---

## 6. Verification Checklist

- [x] `pnpm typecheck` passes with zero errors.
- [x] `pnpm test` passes all existing and new tests in `tests/sqliteRepository.test.ts` and `tests/store.test.ts`.
- [x] `pnpm build` succeeds with zero errors.
- [x] `DDD-42` checklist updated on the Kanban board.
