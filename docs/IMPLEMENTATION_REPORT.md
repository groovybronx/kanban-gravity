# Kanban Gravity V1 — Implementation Report

**Date:** 2026-12-07  
**Version:** `1.0.0`

---

## Summary of Changes

### Lot 1 — P0 Security, Data Integrity & Guardrails

- `src/server/mcp.ts`: Restricted `kanban_delete_card` to `visibility: ["app"]`; restricted `agent_update_run` status input to `queued | running | blocked`; aligned server `version` to `"1.0.0"`.
- `src/server/services/AgentService.ts`: Enforced `card.type === "task"` and `!card.archivedAt` in `startRun` and `reportBlocker`; verified `run.taskId === card.id` in `reportBlocker`; blocked `"approved"` and terminal-state mutations in `updateRun`; blocked re-completion in `completeRun`; capped `agentRuns` at 500 by evicting oldest terminal runs first.
- `src/server/store.ts`: Restricted `moveCard` to active `task` cards, synchronized `card.taskStatus` via `inferTaskStatusFromColumnId`, emitted `TaskMoved`, and cleaned dangling `linkedCardIds` in `deleteCard`.
- `src/shared/types.ts`: Removed `.max(500)` from `BoardSchema.decisions` to prevent store write failures on long-lived projects.

### Lot 2 — P1 Backend, MCP, Storage & Shell Hardening

- `src/server/services/CardService.ts`: Made `archiveCard` idempotent; restricted `convertIdeaToTasks` to non-archived `idea` cards; added `restore` support in `updateCard`.
- `src/server/services/ConversationService.ts`: Validated `taskId` in `queueInstruction`; prevented regressing `acknowledged` instructions in `markDelivered`/`failInstruction`; made `acknowledgeInstruction` idempotent; truncated `error` to 2000 chars.
- `src/server/services/KnowledgeService.ts`: Enforced `proposed -> approved/rejected` and `approved -> superseded` (with `approved` distinct replacement) transitions; included `delivered` instructions in `buildContext`.
- `src/server/store.ts`: Added inter-process lockfile (`boards.json.lock` with stale-lock recovery), atomic `flag: "wx"` V1 backup, `fsync` + Windows `EPERM`/`EBUSY` rename retries, read-only `getViewPayload` (no `activeBoardId` mutation), `keyPrefix` 8-char slicing in `createBoard`, and FK checks in `recordActionRun`.
- `src/server/mcp.ts`: Filtered `formatBoardSummaryText` and `project_get_overview` pipeline counts to active tasks; aligned `.trim().min(1)` / `.max()` bounds; surfaced `KanbanStoreError.code` in `formatErrorResult`; added `restore` to `kanban_update_card`.
- `src/server/actionRunner.ts`: Added UTF-8 boundary trimming on 64 KiB truncation and Windows `taskkill /T /F` timeout fallback.

### Lot 3 — P1 Frontend UI/UX & MCP Synchronization

- `src/ui/hooks/useKanbanApp.ts`: Fixed `ontoolresult` to refresh the board on non-view V1 tool payloads; added `taskStatus` and `restore` to `UpdateCardInput`; fixed `retryInstruction` catch block and partial error reporting; updated `appInfo.version` to `"1.0.0"`.
- `src/ui/styles.css`: Replaced undefined CSS variables (`--border`, `--surface-hover`, `--surface-elevated`, `--accent`, `--radius-*`) with `--kg-*` tokens; added `html[data-theme="light"]` overrides; fixed `<form>` flex scrolling inside `.kg-modal` and narrow side-pane responsiveness.
- `src/ui/App.tsx`: Added startup `Retry` button, contextual `+ New Card` default (`task` on Board), `key={board.id}` on `ConversationsTab` and `ActionsTab`, and pending decisions count on `Ideas & Notes` badge.
- `src/ui/components/CardModal.tsx`: Added `taskStatus`, `blocked`, and `blockerReason` editors; synced form state on external card updates; disabled submit during `isMutating`; added `"Changes requested"` badge on runs.
- `src/ui/components/PipelineTab.tsx`, `BoardTab.tsx`, `IdeasNotesTab.tsx`, `ConversationsTab.tsx`, `KnowledgePanel.tsx`, `ActionsTab.tsx`, `OverviewTab.tsx`: Fixed `latestRun` badges in List view, WIP badge vs filter mismatch, `ideaStatus` selector, `Restore` button, draft preservation on send failure, full decision description display, `approved`-only supersede candidates, active-task column deletion check, and deleted-task guard in Overview.

### Lot 4 — Acceptance Tests, Plans & Documentation

- Added `tests/acceptance.test.ts` (Tests A–I) and updated `tests/mcp.test.ts`.
- Organized dated plans under `docs/plans/`.
- Updated `README.md`, `AGENTS.md`, `docs/USER_GUIDE.md`, and `plugin/skills/kanban-workflow/SKILL.md`.
- Produced `docs/AUDIT.md`, `docs/SECURITY_REPORT.md`, `docs/IMPLEMENTATION_REPORT.md`, `docs/TEST_REPORT.md`, and `CHANGELOG.md`.
