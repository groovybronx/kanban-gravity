# Plan 4 — SQLite Persistence Simplification

> **Goal:** Eliminate the whole-store snapshot bottleneck in `SqliteRepository.ts` (`DELETE FROM` all 12 tables + N+1 `SELECT`s on every read/write), break circular imports between `store.ts`, `SqliteRepository.ts`, and `jsonToSqlite.ts`, and streamline schema migrations.
> **Tracking Rule:** Every step and sub-task below must be checked off (`[x]`) and verified (`pnpm typecheck`, `pnpm test`, `pnpm build`) before marking complete.

---

## 1. Context & Motivation

- `StoreRepository` (`src/server/repositories/StoreRepository.ts`) only exposes whole-store `read()` and `update(mutator)`.
- Consequently, `SqliteRepository.ts` (1,197 lines) treats SQLite as a relational wrapper around an in-memory JSON blob:
  - Every `read()` (`readStoreFromDb`, `L644–923`) runs N+1 queries (9 `SELECT`s per board) and runs `KanbanStoreSchema.parse()` over all boards and entities.
  - Every `write()` (`writeStoreToDb`, `L925–1196`) runs `KanbanStoreSchema.parse(data)`, executes `DELETE FROM` on all **12 tables**, and re-inserts every row across every board.
- In `sqlite` mode (`src/server/index.ts:77–79`), `KanbanStore` wraps `SqliteRepository` as a `StoreRepository` proxy, creating an extra layer of indirection and circular imports (`store.ts` ↔ `jsonToSqlite.ts` ↔ `SqliteRepository.ts`).
- `SqliteRepository.initializeDatabase` (`L448–642`) runs 5 ad-hoc `PRAGMA table_info`/`ALTER TABLE` blocks that ignore `store_meta.schema_version`.

### Out of Scope

- Changing on-disk SQLite file path or breaking backward compatibility with existing `boards.json` → SQLite cold-start migrations (`DDD-42`).
- Changing MCP tool contracts.

---

## 2. Implementation Plan

### Step 1 — Break Circular Imports & Clarify Storage Bootstrap

- [ ] Extract shared backup/error utilities (`writeRotatedBackup`, `isErrnoException`, `KanbanStoreError`) into `src/server/storageUtils.ts` so `store.ts`, `jsonToSqlite.ts`, and `SqliteRepository.ts` have a strict acyclic dependency graph.
- [ ] Consolidate V1/V2 JSON parsing, Zod validation, and `.bak` rotation (currently duplicated between `KanbanStore.readOrSeed` in `store.ts:285–328` and `loadJsonForSqliteMigration` in `jsonToSqlite.ts:144–192`) into one shared `loadAndMigrateJsonStore` helper.
- [ ] In `src/server/index.ts`, stop wrapping `SqliteRepository` inside `KanbanStore` once board/card domain methods have been moved to `BoardService` / `CardService` (Plan 2): pass `SqliteRepository` directly as `StoreRepository` to services.

### Step 2 — Replace Whole-DB Wipe with Targeted / Scoped Writes

- [ ] **Board-scoped or entity-scoped writes in `SqliteRepository.ts`**:
  - Introduce `writeBoardToDb(boardId, board)` / entity-level upsert/delete helpers (or dirty-board diffing inside `update()`) so mutating a single card, message, or `AgentRun` only touches the affected board/rows inside `BEGIN IMMEDIATE` / `COMMIT` instead of `DELETE FROM` across all 12 tables.
  - Validate only modified/created entities with Zod at mutation boundaries instead of re-parsing the entire multi-board store on every `read()` and `write()`.
- [ ] **Optimize `readStoreFromDb`**:
  - Replace N+1 per-board `SELECT` loops (`L677–898`) with single-pass `SELECT * FROM <table> ORDER BY ...` queries grouped by `board_id` in memory (reducing 9 × B queries to a constant 9 queries regardless of board count), or add `readBoard(boardId)` for single-board lookups (`kanban_get_board`).

### Step 3 — Clean Up Schema Versioning (`store_meta.schema_version`)

- [ ] **`SqliteRepository.initializeDatabase` (`L448–642`)**:
  - Drive schema upgrades sequentially via `store_meta.schema_version` (e.g., `v1 → v2 → v3`) instead of running 5 unconditional `PRAGMA table_info` checks on every startup.
  - Keep `PRAGMA integrity_check` only on cold-start / recovery or behind an explicit check rather than blocking every startup if not needed (preserving `DDD-42` safety guarantees).

---

## 3. Validation Criteria

- [ ] `pnpm typecheck` passes with 0 errors.
- [ ] `pnpm test` passes all tests including `tests/sqliteRepository.test.ts`, `tests/store.test.ts`, and `tests/acceptance.test.ts`.
- [ ] `pnpm build` succeeds cleanly.
- [ ] Zero circular imports between `store.ts`, `SqliteRepository.ts`, and `jsonToSqlite.ts`.
- [ ] Single-card/run mutations no longer wipe and re-insert unaffected boards/tables.
