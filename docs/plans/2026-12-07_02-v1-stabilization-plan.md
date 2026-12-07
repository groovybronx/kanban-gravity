# Kanban Gravity — V1 Stabilization Plan (2026-12-07)

This plan tracks the V1 stabilization mission based on the full technical, security, storage, UI/UX, and documentation audit.

## Lot 1 — P0: Security, Data Integrity & Critical Guardrails

- [x] Restrict `kanban_delete_card` to `visibility: ["app"]` in `src/server/mcp.ts` and clean dangling `linkedCardIds` in `src/server/store.ts`.
- [x] Block `"approved"` (and terminal transitions) in `agent_update_run` (`src/server/mcp.ts`) and enforce state-transition guards in `AgentService.updateRun` and `completeRun` (`src/server/services/AgentService.ts`).
- [x] Synchronize `card.taskStatus` in `KanbanStore.moveCard` (`src/server/store.ts`) and emit `TaskMoved`.
- [x] Remove `.max(500)` from `BoardSchema.decisions` (`src/shared/types.ts`) and cap `board.agentRuns` safely in `AgentService.startRun` / `reportBlocker` so store writes never fail at 501 items.

## Lot 2 — P1: Business Logic, MCP, Storage & Shell Hardening

- [x] Enforce `card.type === "task"`, `!card.archivedAt`, and `run.taskId === card.id` in `AgentService.startRun` and `reportBlocker`.
- [x] Isolate ideas/notes from Kanban pipeline (`moveCard` rejects non-tasks/archived, `formatBoardSummaryText` & `project_get_overview` count tasks only, `card_convert` rejects non-ideas/archived).
- [x] Enforce state-machine guards in `ConversationService` (no regressing `acknowledged`, idempotent ack, validate `taskId`, truncate `error`, emit `InstructionFailed`) and `KnowledgeService` (`proposed` -> `approved`/`rejected`, valid `supersedeDecision`, include `delivered` in `buildContext`).
- [x] Make `open_kanban` and `kanban_get_board` read-only (`getViewPayload` does not mutate `activeBoardId` on disk).
- [x] Align MCP Zod input schemas with `src/shared/types.ts` bounds, validate `cardId`/`columnId` in action run recording, and preserve `KanbanStoreError.code`.
- [x] Harden `KanbanStore` (`src/server/store.ts`): inter-process lockfile, atomic `wx` V1 backup, `fsync` + Windows `EPERM` retry, `keyPrefix` slicing in `createBoard`.
- [x] Harden `actionRunner.ts`: UTF-8 safe `MAX_OUTPUT_BYTES` slicing and Windows `taskkill /T /F` fallback on timeout.

## Lot 3 — P1: Frontend UI/UX & MCP Synchronization

- [x] Fix `applyToolResult` in `src/ui/hooks/useKanbanApp.ts` to refresh the board on non-view V1 tool payloads, add `taskStatus` to `UpdateCardInput`, fix `retryInstruction` error handling, and align `appInfo.version` to `1.0.0`.
- [x] Fix undefined CSS variables (`--border`, `--surface-hover`, etc.), light-theme overrides, modal `<form>` flex scroll, and narrow side-pane responsiveness in `src/ui/styles.css`.
- [x] Fix `App.tsx` (startup `Retry`, contextual `+ New Card`, `key={board.id}` on `ConversationsTab`/`ActionsTab`, pending decisions badge).
- [x] Fix `CardModal.tsx` (`taskStatus`, `blocked`/`blockerReason`, external update sync, full instructions view, `Request changes` visual indicator).
- [x] Fix `PipelineTab.tsx` (`latestRun` badges, filters, `"+ Add task here"`), `BoardTab.tsx` (WIP count vs filtered cards, empty filter state), `IdeasNotesTab.tsx` (`ideaStatus`, `Restore`, `isMutating`), `ConversationsTab.tsx` (preserve drafts on error), `KnowledgePanel.tsx` (expandable descriptions, `Reject` confirmation, `approved`-only replacements), `ActionsTab.tsx` (active tasks count on column delete), and `OverviewTab.tsx` (guard deleted `taskId`).

## Lot 4 — P1/P2: Acceptance Tests A–I, Versioning & Deliverables

- [x] Add/complete Vitest acceptance tests covering scenarios A through I (including restart persistence, cross-board isolation, malformed MCP params, shell injection payloads, and full V1->V2 migration).
- [x] Harmonize version `1.0.0` across `src/server/mcp.ts`, `src/ui/hooks/useKanbanApp.ts`, `package.json`, and `plugin/plugin.json`.
- [x] Update `README.md`, `AGENTS.md`, `docs/USER_GUIDE.md`, and `plugin/skills/kanban-workflow/SKILL.md`.
- [x] Produce final deliverables: `AUDIT.md`, `SECURITY_REPORT.md`, `IMPLEMENTATION_REPORT.md`, `TEST_REPORT.md`, and `CHANGELOG.md`.
