# Changelog

All notable changes to **Kanban Gravity** are documented in this file.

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
