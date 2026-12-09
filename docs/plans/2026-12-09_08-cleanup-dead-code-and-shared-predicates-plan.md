# Plan 1 — Dead Code Cleanup & Shared Predicates Consolidation

> **Goal:** Remove test-only/dead surface area, eliminate duplicated predicates and validation constants across `src/shared/`, `src/server/`, and `src/ui/`, and stop shipping server-only prompt templates in the UI bundle.
> **Tracking Rule:** Every step and sub-task below must be checked off (`[x]`) and verified (`pnpm typecheck`, `pnpm test`, `pnpm build`) before marking complete.

---

## 1. Context & Motivation

During the codebase audit, multiple legacy/test-only APIs and duplicated rules were found to have drifted out of sync:

- `KanbanStore.createCard` / `updateCard` duplicate `CardService` with stale error messages and missing `CardCreated` events.
- `SqliteRepository.searchFts` / `fts_entries` are rebuilt on every write (`writeStoreToDb`) despite having **0 production callers**.
- `ActivityService.recordEvent` / `listEvents`, `KnowledgeService.getDecisionChain`, and `AgentService.startRun` / `completeRun` are only called in `tests/`.
- `isActiveRun` and `isPendingInstruction` predicates, `sortedColumns`, `INSTRUCTION_BADGE`/`AUTHOR_BADGE`, `MAX_CARD_LINKED_FILES`, and Zod bounds (`tags`, `linkedFiles`, `summary`) are duplicated with mismatched values across `src/shared/`, `src/server/`, and `src/ui/`.
- `src/shared/defaults.ts` embeds ~160 lines of multi-line server agent prompts (`createSimpleColumns`, `createAdvancedColumns`) into the client Vite bundle even though the UI only imports `inferColumnRole`.

### Out of Scope

- Splitting `mcp.ts` or `useKanbanApp.ts` (covered in Plans 2 and 3).
- Changing SQLite's whole-store persistence model (covered in Plan 4).

---

## 2. Implementation Plan

### Step 1 — Unify Shared Predicates, Constants & Schema Reuse (`src/shared/` & `src/server/`)

- [x] **`src/shared/types.ts` & `src/server/mcp.ts`**:
  - Export reusable field schemas or shared bounds constants from `src/shared/types.ts` (e.g., `MAX_CARD_TAGS = 40`, `MAX_CARD_LINKED_FILES = 30`, `MAX_LINKED_FILE_PATH_LENGTH = 500`, `MAX_AGENT_RUN_SUMMARY = 5000`).
  - Replace inline Zod bounds in `src/server/mcp.ts` (`kanban_create_card`, `kanban_update_card`, `agent_complete_run`, `git_link_card`) with the shared schemas/constants so `mcp.ts` and `CardSchema` / `AgentRunSchema` never diverge.
- [x] **Centralize `isActiveRun` & `isPendingInstruction`**:
  - Define canonical `ACTIVE_AGENT_RUN_STATUSES` / `isActiveAgentRun(run)` and `PENDING_INSTRUCTION_STATUSES` / `isPendingInstruction(instruction)` helpers in `src/shared/notifications.ts` (or `src/shared/types.ts`).
  - Replace the diverging inline filters in `src/server/mcp.ts` (`formatBoardSummaryText` L60–69, `project_get_overview` L754–765), `src/server/services/KnowledgeService.ts` (L433–448), and `src/server/services/ConversationService.ts` (L204–209).
- [x] **Move `formatBoardSummaryText` out of `mcp.ts`**:
  - Move `formatBoardSummaryText` (`src/server/mcp.ts:50–94`) and `git_link_card` text formatting (`src/server/mcp.ts:1670–1702`) into `src/server/formatters.ts`.

### Step 2 — Deduplicate `taskStageTransition.ts`, `store.ts` & `shared/defaults.ts`

- [x] **`src/server/services/taskStageTransition.ts`**:
  - Replace `normalizeColumnCardOrders` (`L30–37`) with a shared `normalizeCardOrders` helper imported from `src/server/store.ts` (or `src/shared/`).
  - Replace `normalizeColumnToken` (`L148–153`) with `normalizeRoleToken` exported from `src/shared/defaults.ts`.
  - Replace the duplicated `TaskMoved` + `> 1000` splice block (`L82–97`) and `store.ts:845–861` with `ActivityService.appendEvent` (`src/server/services/ActivityService.ts:34–54`).
  - Align `STAGE_COLUMN_ALIASES` / `STAGE_TARGET_ROLES` (`L122–146`) with `inferColumnRole` (`src/shared/defaults.ts:23–79`) and document or remove the hardcoded `!== "plan"` exception (`L204–206`).
- [x] **Split server-only seed prompts out of `src/shared/defaults.ts`**:
  - Keep lightweight `inferColumnRole`, `inferTaskStatusFromColumn`, and `normalizeRoleToken` in `src/shared/defaults.ts`.
  - Move `createSimpleColumns`, `createAdvancedColumns`, `createPresetColumns`, and `createDefaultColumns` (with their ~160 lines of agent prompt templates) to `src/server/seedDefaults.ts` so they are excluded from the UI bundle.

### Step 3 — Remove Dead & Test-Only Surface Area

- [x] **`src/server/store.ts`**:
  - Remove legacy `KanbanStore.createCard` (`L583–637`) and `KanbanStore.updateCard` (`L639–700`), and update `tests/store.test.ts` / `tests/sqliteRepository.test.ts` to test `CardService.createCard` / `CardService.updateCard`.
  - Remove single-caller `writeBackupIfMissing` (`L339–342`) and dead fallback in `KanbanStore.updateIfChanged` (`L215–217`, or ensure `StoreRepository.updateIfChanged` is non-optional).
- [x] **`src/server/services/`**:
  - Remove test-only `ActivityService.recordEvent` and `ActivityService.listEvents` (`ActivityService.ts:59–93`) and update `tests/activityAndNotifications.test.ts`, `tests/pendingInstructionBackoff.test.ts`, and `tests/services.test.ts` to use `ActivityService.appendEvent` / `repo.read()`.
  - Remove test-only `KnowledgeService.getDecisionChain` (`KnowledgeService.ts:305–307`) and test `getDecisionGraphChain` directly in `tests/knowledge.test.ts`.
  - Remove test-only `AgentService.startRun` (`L210–213`) and `AgentService.completeRun` (`L522–525`) wrappers; migrate tests to `startRunWithTransition` / `completeRunWithTransition` (renamed to `startRun` / `completeRun`).
- [x] **`src/server/repositories/SqliteRepository.ts`**:
  - Remove unused `SqliteRepository.getDbPath` (`L320–322`).
  - Evaluate `fts_entries` / `searchFts` (`L218–234`, `L288–298`, `L381–413`): kept `searchFts` for `tests/sqliteRepository.test.ts`; `fts_entries` write optimization deferred to Plan 4.

### Step 4 — UI Constant & Helper Deduplication (`src/ui/`)

- [x] Remove re-declared `INSTRUCTION_BADGE` / `AUTHOR_BADGE` in `src/ui/components/ConversationsTab.tsx:33–50` and import them from `src/ui/theme.ts:127–144`.
- [x] Extract `sortColumns(columns)` into `src/ui/theme.ts` (or `src/shared/defaults.ts`) and replace the 6 inline `[...board.columns].sort((a, b) => a.order - b.order)` copies (`App.tsx`, `CardModal.tsx`, `BoardTab.tsx`, `PipelineTab.tsx`, `ActionsTab.tsx`, `BoardModals.tsx`).
- [x] Extract shared `matchesQuery` into `src/shared/knowledgeSearch.ts` (replacing duplicates in `BoardTab.tsx:8–14` and `IdeasNotesTab.tsx:55–61`).

---

## 3. Validation Criteria

- [x] `pnpm typecheck` passes with 0 errors.
- [x] `pnpm test` passes all unit & integration tests (all updated test files passing without skipped assertions).
- [x] `pnpm build` succeeds and produces a smaller `dist/ui/index.html` bundle without server prompt strings.
