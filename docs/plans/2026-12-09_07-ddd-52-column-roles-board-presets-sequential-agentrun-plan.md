# DDD-52 — Explicit Column Roles, Simple/Advanced Board Presets & Sequential AgentRun Progression

- **Card**: `DDD-52` (Board: `ddd`)
- **Date**: 2026-12-09
- **Builds on**: `DDD-44`, `DDD-49`
- **Status**: Planned

## 1. Context & Objective

Currently, stage inference (`inferTaskStatusFromColumnId` in `src/shared/defaults.ts` and `STAGE_COLUMN_ALIASES` / `isTerminalColumn` in `src/server/services/taskStageTransition.ts`) relies on column ID/title heuristics, boards are always created with a single 7-column pipeline, and `AgentService.approveRun` only marks an `AgentRun` as `"approved"` without advancing the card to the next pipeline stage.

This plan introduces:

1. Explicit `Column.role` (`"backlog" | "active" | "review" | "done"`) in shared schemas, SQLite persistence, and column configuration UI.
2. Two English board presets — **Simple** (4 columns) and **Advanced** (7 columns, default) — selectable via `kanban_create_board` and `BoardSettingsModal`.
3. Sequential, `column.order`-driven `AgentRun` progression in `AgentService.approveRun` upon explicit human approval, while strictly preserving Human-in-the-Loop (HITL) guards.

### Out of Scope

- Outbox / event-driven automation rules (`DDD-12`)
- Multi-agent task claiming (`DDD-11`)
- Changes to Idea / Note non-column behavior

---

## 2. Implementation Plan

### Step 1 — Shared Types & Board Presets (`src/shared/`)

- [ ] **`src/shared/types.ts`**:
  - Add `ColumnRoleSchema = z.enum(["backlog", "active", "review", "done"])` and export `ColumnRole`.
  - Add `role: ColumnRoleSchema.optional()` to `ColumnSchema` (keeping it optional at the schema boundary for backward compatibility with legacy JSON and `kanban_save_columns` callers, normalized on load/save).
  - Add `BoardPresetSchema = z.enum(["simple", "advanced"])` and export `BoardPreset`.
- [ ] **`src/shared/defaults.ts`**:
  - Add `inferColumnRole(col: Pick<Column, "id" | "title">): ColumnRole` mapping standard IDs/titles (`backlog`/`inbox` → `"backlog"`, `plan`/`preparing`/`develop`/`in_progress`/`doing` → `"active"`, `test`/`qa`/`uat`/`deploy`/`review` → `"review"`, `complete`/`done` → `"done"`, fallback `"active"`).
  - Add `inferTaskStatusFromColumn(col: Pick<Column, "id" | "title"> & { role?: ColumnRole }): TaskStatus` prioritizing `col.role` (`done` → `"done"`, `review` → `"review"`, `backlog` → `"todo"`, `active` → `"preparing"` for `plan`/`preparing` else `"in_progress"`), keeping `inferTaskStatusFromColumnId` as a backward-compatible wrapper.
  - Add `createSimpleColumns(): Column[]` (4 English columns: `Backlog` [`backlog`], `In Progress` [`active`], `Review` [`review`], `Done` [`done`]).
  - Add `createAdvancedColumns(): Column[]` (the existing 7 columns enriched with explicit `role`: `Backlog` [`backlog`], `Plan` [`active`], `Develop` [`active`], `Test` [`review`], `UAT` [`review`], `Deploy` [`review`], `Complete` [`done`]).
  - Add `createPresetColumns(preset: BoardPreset = "advanced"): Column[]` and delegate `createDefaultColumns()` to `createPresetColumns("advanced")`.

### Step 2 — SQLite Persistence & Store (`src/server/`)

- [ ] **`src/server/repositories/SqliteRepository.ts`**:
  - Add `role TEXT NOT NULL DEFAULT 'active'` to `CREATE TABLE IF NOT EXISTS columns`.
  - In `ensureSchema` (via `PRAGMA table_info(columns)`), add `ALTER TABLE columns ADD COLUMN role TEXT NOT NULL DEFAULT 'active';` if missing, and backfill existing rows using `inferColumnRole({ id, title })`.
  - Include `role` in `readAll` column hydration (falling back to `inferColumnRole` when null/empty) and in `writeAll` (`INSERT INTO columns`).
- [ ] **`src/server/store.ts`**:
  - Extend `createBoard` (`CreateBoardInput`) to accept `preset?: BoardPreset` and initialize columns with `createPresetColumns(input.preset)`.
  - In `saveColumns`, normalize any column missing `role` via `inferColumnRole(col)`.

### Step 3 — Stage Transitions & Sequential `AgentRun` Progression (`src/server/services/`)

- [ ] **`src/server/services/taskStageTransition.ts`**:
  - Update `isTerminalColumn(col)` to check `col.role === "done"` first, falling back to normalized `id`/`title` only when `role` is absent.
  - Update `moveTaskCardInBoard` to compute `card.taskStatus = inferTaskStatusFromColumn(targetColumn)` (and align `CardService.ts` call sites if they still use `inferTaskStatusFromColumnId`).
  - Update `resolveTargetColumn` to prioritize `col.role` (e.g. targeting `"review"` columns) before `STAGE_COLUMN_ALIASES`, while never auto-resolving to `role === "done"`.
  - Add `getNextSequentialColumn(columns: Column[], currentColumnId: string): Column | undefined` sorting by `order` ascending and returning the immediate next column (`idx + 1`).
  - Add `advanceTaskToNextStageInBoard(board, card, { actor, now, allowDone?: boolean }): StageTransitionResult`:
    - Uses `getNextSequentialColumn` to advance strictly one step along `column.order`.
    - Enforces `card.blocked` (`"task_blocked"`) and missing/last column guards.
    - Blocks moving into a terminal (`role === "done"`) column unless `allowDone === true` (`"opted_out"`).
- [ ] **`src/server/services/AgentService.ts`**:
  - Update `approveRun(boardId, runId)`:
    - After transitioning `run.status` from `"awaiting_review"` to `"approved"`, resolve the non-archived `"task"` card (`run.taskId`) and call `advanceTaskToNextStageInBoard(board, task, { actor: "user", now, allowDone: true })`.
    - Record the `stageTransition` summary in the `AgentRunApproved` activity event payload.
  - Verify `completeRun` continues to never auto-approve runs and never auto-move tasks to `done`.

### Step 4 — MCP Contracts & UI (`src/server/mcp.ts`, `src/ui/`)

- [ ] **`src/server/mcp.ts`**:
  - Add optional `preset: BoardPresetSchema.optional()` to `kanban_create_board` `inputSchema` (defaulting to `"advanced"`).
  - Keep `agent_approve_run` response backward-compatible (`{ run, stageTransition? }`).
- [ ] **`src/ui/hooks/useKanbanApp.ts` & `src/ui/components/BoardModals.tsx`**:
  - Pass `preset?: BoardPreset` through `createBoard` in `useKanbanApp.ts`.
  - Add a preset selector (`Advanced (7 stages)` / `Simple (4 stages)`) to the Create Board form in `BoardSettingsModal`.
- [ ] **`src/ui/components/ActionsTab.tsx`**:
  - Add `role: ColumnRole` to `ColumnDraft`, `columnToDraft`, column badge display, the column edit form (`handleSaveColumn`), and the add-column form (`handleAddColumn`).

### Step 5 — Tests (`tests/`)

- [ ] **`tests/sqliteRepository.test.ts`**:
  - Test schema migration from a `columns` table without `role` (`ALTER TABLE` + inferred backfill).
  - Test `Column.role` round-trip persistence.
- [ ] **`tests/services.test.ts`**:
  - Test `createBoard` with `"simple"` (4 columns) and `"advanced"` (7 columns, default).
  - Test `taskStageTransition` role-based resolution, `inferTaskStatusFromColumn`, and `advanceTaskToNextStageInBoard` (no stage skipping, `done` blocked when `allowDone` is false).
  - Test `AgentService.approveRun` sequential progression (`Test -> UAT -> Deploy -> Complete` on Advanced; `In Progress -> Review -> Done` on Simple), blocked-task handling, and `completeRun` HITL boundary.

---

## 3. Risks & Regression Guards

- **Existing Board Migration**: `PRAGMA table_info(columns)` + `ALTER TABLE` must be idempotent and backfill `role` via `inferColumnRole`; any JSON schema bump must preserve `.bak` rotation.
- **Backward Compatibility**: `ColumnSchema.role` optionality + normalization ensures existing `boards.json` files, `kanban_save_columns` calls, and existing tests continue working without breaking contracts.
- **Strict HITL**: `completeRun` must never set `allowDone: true` or target `role === "done"`; only human-triggered `agent_approve_run` (`visibility: ["app"]`) may advance a card into a `done` column.

---

## 4. Verification Steps

1. Run full static checks, test suite, and build:

   ```bash
   pnpm typecheck && pnpm test && pnpm build
   ```

2. Verify all existing suites (`store.test.ts`, `mcp.test.ts`, `services.test.ts`, `sqliteRepository.test.ts`) pass with zero regressions.
3. Manually verify in the UI:
   - Creating a **Simple** (4-col) vs **Advanced** (7-col) board in `BoardSettingsModal`.
   - Viewing and editing `Column.role` in `ActionsTab`.
   - Approving sequential `AgentRun`s to confirm step-by-step progression along `column.order`.
