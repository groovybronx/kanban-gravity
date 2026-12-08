# DDD-09 / Step P2.3 — Richer Agent Bridge, Notifications & Full Activity Timeline

- **Card:** `DDD-09`
- **Board:** `ddd` (`board-07902eea`)
- **Status:** Completed
- **Date:** 2026-12-09

---

## 1. Scope & Objectives

1. **Dedicated Activity Timeline (`ActivityTimelineTab.tsx`)**: Full view of `board.activityEvents` with filters by actor category (`user | agent | system`), event type (`ActivityEventType`), and card (`cardId`), including direct navigation to the referenced card.
2. **In-App Notification Badges**: Surface actionable attention counts (`Awaiting Review` agent runs, `Blocked` tasks/runs, `Proposed` decisions, and `queued`/`failed` instructions) in the main navigation and header.
3. **PendingInstruction Retry/Backoff & Diagnostics**: Persist retry/backoff metadata (`lastAttemptAt`, `nextRetryAt`) with capped exponential backoff, log delivery failures as activity events, and expose delivery diagnostics in the UI.

---

## 2. Files to Touch

### Backend, Schemas & Persistence

- `src/shared/types.ts`
  - [x] Extend `PendingInstructionSchema` with `lastAttemptAt: z.string().datetime().nullable().default(null)` and `nextRetryAt: z.string().datetime().nullable().default(null)`.
  - [x] Add `"InstructionFailed"` to `ActivityEventTypeSchema`.
- `src/server/repositories/SqliteRepository.ts`
  - [x] Add `last_attempt_at TEXT` and `next_retry_at TEXT` to the `pending_instructions` table DDL.
  - [x] Add idempotent `PRAGMA table_info(pending_instructions)` + `ALTER TABLE` migration for existing `kanban.db` databases.
  - [x] Update `readBoard` and `writeBoard` to read and persist the new columns.
- `src/server/services/ActivityService.ts`
  - [x] Extend `listEvents(boardId, options)` with optional `actor`, `actorCategory` (`"user" | "agent" | "system"`), and `eventType` filters while preserving backward compatibility.
- `src/server/services/ConversationService.ts`
  - [x] In `failInstruction`: set `lastAttemptAt = now`, compute `nextRetryAt` using capped exponential backoff (`min(30s * 2^(retryCount - 1), 15min)`), and append an `InstructionFailed` activity event.
  - [x] In `markDelivered` and `acknowledgeInstruction`: clear `nextRetryAt = null` (and update `lastAttemptAt` when relevant).
- `src/server/mcp.ts`
  - [x] Keep existing `instruction_*` tool contracts backward-compatible and ensure new `PendingInstruction` fields serialize cleanly.

### Frontend & Pure Helpers

- `src/shared/activity.ts` _(new)_
  - [x] Implement deterministic `classifyActivityActor(actor): "user" | "agent" | "system"` (`"system"` / `"bridge"` → `"system"`, `"agent"` / `"mcp"` → `"agent"`, others → `"user"`) and multi-criteria event filtering (`actorCategory`, `eventType`, `cardId`, `search`).
- `src/shared/notifications.ts` _(new)_
  - [x] Implement pure `computeNotificationCounts(board)` returning `{ awaitingReviewRuns, blockedTasks, blockedRuns, proposedDecisions, pendingInstructions, failedInstructions, totalAttention }`.
- `src/ui/components/ActivityTimelineTab.tsx` _(new)_
  - [x] Build filter bar (`all | user | agent | system`, `eventType`, `cardId`, `search`, reset) and chronological event list with relative timestamps, payload summary, and `onSelectCard` navigation.
- `src/ui/App.tsx`
  - [x] Extend `ActiveTab` with `"activity"` and add the navigation tab/button for `ActivityTimelineTab`.
  - [x] Render in-app notification badges (`Awaiting Review`, `Blocked`, `Proposed`) using `computeNotificationCounts(board)`.
- `src/ui/hooks/useKanbanApp.ts` & `src/ui/components/ConversationsTab.tsx`
  - [x] Respect `nextRetryAt` cooldown during bridge delivery retries while allowing explicit manual force-retry.
  - [x] Display delivery diagnostics on instruction cards (`retryCount`, `lastAttemptAt`, `nextRetryAt` countdown/ready state, and `error`).
- `src/ui/styles.css`
  - [x] Add styles for timeline filter controls, attention notification badges, and instruction diagnostic metadata.

### Tests & Documentation

- `tests/activityAndNotifications.test.ts` _(new)_
  - [x] Unit tests for `ActivityService.listEvents` filters, `classifyActivityActor`, `filterActivityEvents`, and `computeNotificationCounts`.
- `tests/pendingInstructionBackoff.test.ts` _(new)_
  - [x] Unit tests for `failInstruction` backoff calculation, `markDelivered`/`acknowledgeInstruction` reset, `InstructionFailed` activity logging, and SQLite `pending_instructions` migration.
- `docs/plans/2026-12-07_01-implementation-plan-v1-p2-p3.md`
  - [x] Check off `Step P2.3` tasks and validation once all checks pass.

---

## 3. Risks & Mitigations

- **Backward Compatibility (`boards.json` & `kanban.db`)**: Existing records lack `lastAttemptAt` and `nextRetryAt`. All new Zod fields must use `.nullable().default(null)` and `SqliteRepository` must run an idempotent `PRAGMA table_info` + `ALTER TABLE` migration.
- **Heterogeneous `ActivityEvent.actor` Values**: Existing events use `"bridge"`, `"system"`, `"agent"`, `"mcp"`, or custom user names. `classifyActivityActor` must map them deterministically without hiding events.
- **Stateless MCP vs UI Backoff**: Because the UI panel can close/reopen at any time, `nextRetryAt` must be persisted on the server rather than relying solely on in-memory React timers.
- **Guardrails**: Never auto-approve decisions or auto-delete failed instructions or activity history.

---

## 4. Verification Steps

- [x] Run `pnpm typecheck` with zero errors.
- [x] Run `pnpm test` with all suites passing (including `tests/activityAndNotifications.test.ts` and `tests/pendingInstructionBackoff.test.ts`).
- [x] Run `pnpm build` with zero errors.
