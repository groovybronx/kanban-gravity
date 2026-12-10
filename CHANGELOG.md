# Changelog

All notable changes to **Kanban Gravity** are documented in this file.

## [Unreleased] — 2026-12-10

### Added & Hardened (Reliability & Release Hardening — Plan 13)

- **Node.js Runtime Compatibility**: Enforced `engines.node >= 22.13.0` in `package.json` and added pre-launch version checks with clear diagnostics in `plugin/bin/kanban-server`.
- **AgentRun State Machine & Deduplication**: Centralized transition validation (`AGENT_RUN_TRANSITIONS`), enforced single active `AgentRun` per `(board_id, task_id)` at service and SQLite partial unique index (`schema_version = 4`) levels, and added structured observability logs.
- **Instruction Delivery Lifecycle & Crash Recovery**: Added `sending` and `delivery_unknown` states for `PendingInstruction` with explicit human recovery (`Resend` / `Mark Acknowledged`) and idempotent startup crash recovery for interrupted `sending` instructions and orphaned `running` runs.
- **Pipeline Role Resolution**: Prioritized explicit `Column.role` over ID/title heuristics in `taskStageTransition.ts`.
- **SQLite FTS5 Consistency & Migration**: Excluded archived cards from `fts_entries`, added `rebuildFtsIndex()` and `schema_version = 5` FTS5 rebuild migration, and documented why `searchBoardKnowledge` remains the canonical board-scoped search engine.
- **UI Reliability & Accessibility**: Hardened `ModalShell` (initial focus, `Tab`/`Shift+Tab` focus trap, focus restoration, topmost `Escape`, ref-counted body scroll lock), `ConfirmButton` (async double-click protection and error recovery), and `useMcpHost` (`runGuardedBoardMutation` stale-board response/error rejection).

### Changed

- **MCP & Service Modularization (Plan 2)**: Split `src/server/mcp.ts` into 6 domain registrars under `src/server/mcp/`, extracted `BoardService`, moved card mutation/history logic from `store.ts` into `CardService`, added shared `cardDomainHelpers.ts`, and made `KnowledgeService.buildContext` token tracking incremental.
- **UI Decomposition & State Unification (Plan 3)**: Decomposed `useKanbanApp.ts` into focused hooks (`useMcpHost`, `useBoardSync`, `useGitStatus`, `useCardActions`, `useConversationsAndKnowledge`) with a single `executeToolCall` / `runBoardMutation` pipeline; split `CardModal.tsx` into 7 section sub-components with unified `CardDraftState`; replaced imperative focus nonces with typed `NavigationTarget` in `App.tsx`; unified `BoardTab`/`PipelineTab` filters (`useTaskFilters` + `TaskFilterBar`); merged `HistoryTab` into `ActivityTimelineTab`; extracted shared `ErrorBanner`.
- **SQLite Persistence Simplification (Plan 4)**: Broke circular imports between `store.ts` and `jsonToSqlite.ts` via `src/server/storageUtils.ts`; replaced whole-DB 12-table wipes and N+1 reads in `SqliteRepository.ts` with board-scoped writes (`writeChangedBoardsToDb` / `writeBoardToDb`) and 9 single-pass batch `SELECT` queries; added `schema_version = 3` tracking and `PRAGMA quick_check`.

### Removed

- **Dead Code & Duplicated Predicates (Plan 1)**: Removed unused store/service wrappers and deduplicated shared predicates (`isActiveAgentRun`, `isPendingInstruction`, `sortColumns`, `matchesCardQuery`) and UI badge maps.
- **Legacy JSON Runtime Backend**: Removed `src/server/store.ts` (`KanbanStore`) and `--storage=json` / `KANBAN_STORAGE=json` runtime mode; the server now runs exclusively on `SqliteRepository` (`kanban.db`) while retaining cold-start `boards.json` (v1/v2) → SQLite migration in `storageUtils.ts` and `jsonToSqlite.ts`.

## [1.0.0] — 2026-12-07

### Security

- Restricted `kanban_delete_card` to `visibility: ["app"]` so agents must use `card_archive` instead of permanently deleting cards.
- Restricted `agent_update_run` to `queued | running | blocked` and enforced service-level guards so only human review (`agent_approve_run`) can approve an `AgentRun`.
- Hardened `actionRunner.ts` with UTF-8 safe 64 KiB output truncation and Windows `taskkill /T /F` child-tree termination on timeout.
- Enforced `card.type === "task"`, `!archivedAt`, and `run.taskId === card.id` checks in `AgentService`.

### Fixed

- Synchronized `card.taskStatus` when moving tasks across columns in `KanbanStore.moveCard` and exposed `taskStatus`, `blocked`, and `blockerReason` in `CardModal`.
- Cleaned dangling `linkedCardIds` when deleting a card.
- Removed `.max(500)` cap on `BoardSchema.decisions` and added terminal-first eviction at 500 `agentRuns` to prevent store write failures.
- Added inter-process lockfile (`boards.json.lock`), atomic `flag: "wx"` V1 backup, `fsync`, and Windows rename retries in `KanbanStore`.
- Prevented `open_kanban` and `kanban_get_board` from mutating `activeBoardId` on disk during read-only inspection.
- Enforced state-machine guards in `ConversationService` (instructions) and `KnowledgeService` (decisions), and included `delivered` instructions in `project_get_context`.
- Fixed `useKanbanApp.ts` `ontoolresult` to refresh the board on non-view V1 tool payloads instead of raising a false error.
- Fixed undefined CSS variables, light-theme overrides, modal `<form>` flex scrolling, board-switch state isolation in `ConversationsTab`/`ActionsTab`, and missing UI controls (`Restore`, `ideaStatus`, startup `Retry`, `PipelineTab` `latestRun` badges).
- Harmonized runtime version `1.0.0` across `package.json`, `plugin/plugin.json`, `src/server/mcp.ts`, and `src/ui/hooks/useKanbanApp.ts`.

### Added

- End-to-end acceptance test suite (`tests/acceptance.test.ts`) covering scenarios A through I.
- Stabilization reports (`docs/AUDIT.md`, `docs/SECURITY_REPORT.md`, `docs/IMPLEMENTATION_REPORT.md`, `docs/TEST_REPORT.md`) and dated plans under `docs/plans/`.
