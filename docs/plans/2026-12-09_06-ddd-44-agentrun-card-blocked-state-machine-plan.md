# DDD-44 Implementation Plan: Enforce AgentRun <-> Card.blocked State Machine & Custom Stage Progression

**Card:** DDD-44
**Branch:** `feat/ddd-44-agentrun-card-blocked-state-machine`
**Date:** 2026-12-09

## Objective

Enforce a bidirectional `AgentRun.status === "blocked"` <-> `Card.blocked` / `Card.blockerReason` state machine, prevent invalid `AgentRun` transitions, emit `AgentRunApproved` on approval, unify task creation through `CardService.createCard`, and support custom column stage progression in `advanceTaskStageInBoard` while blocking auto-advance on blocked tasks.

## Implementation Checklist

### 1. Shared Schemas (`src/shared/types.ts`)

- [x] Add `"AgentRunApproved"` to `ActivityEventTypeSchema`.

### 2. Custom Stage Progression & Blocked Guard (`src/server/services/taskStageTransition.ts`)

- [x] Add `"task_blocked"` to `StageTransitionResult.skippedReason`.
- [x] Return `moved: false` with `skippedReason: "task_blocked"` in `advanceTaskStageInBoard` when `card.blocked === true`.
- [x] Implement `resolveTargetColumn(columns, targetColumnId)` with strict exact `col.id === targetColumnId` precedence first, followed by normalized `col.id`/`col.title` alias matching (`"develop"` -> `in-progress`/`in_progress`/`doing`/`dev`/`development`, `"test"` -> `qa`/`review`/`testing`/`verify`), never targeting `complete`/`done`.
- [x] Return `skippedReason: "missing_column"` when no matching column is found.

### 3. Bidirectional Sync in `CardService` (`src/server/services/CardService.ts`)

- [x] Fix `blockerReason` overwrite bug in `CardService.updateCard` so `blocked: false` always forces `card.blockerReason = null` even when `blockerReason` is passed in the same payload.
- [x] When `CardService.updateCard({ blocked: false })` runs, transition any `"blocked"` `AgentRun` on that card to `"queued"` with `blockerReason = null` and `completedAt = null`.
- [x] When `CardService.updateCard({ blocked: true })` runs, leave `"running"` runs untouched (stage auto-advance is blocked by `advanceTaskStageInBoard`).

### 4. State Machine & Sync in `AgentService` (`src/server/services/AgentService.ts`)

- [x] Add `blockerReason?: string | null` to `UpdateAgentRunInput`.
- [x] Reject (`INVALID_STATE`) `AgentService.updateRun` transitions from `"awaiting_review"`, `"approved"`, or `"failed"`.
- [x] On `updateRun` to `"blocked"`: set `run.blockerReason` (from `input.blockerReason` or fallback `input.error`), set `card.blocked = true` + `card.blockerReason`, and emit `AgentRunBlocked`.
- [x] On `updateRun` leaving `"blocked"` (`"queued"` or `"running"`): clear `run.blockerReason = null` and `run.completedAt = null`, and clear `card.blocked = false` + `card.blockerReason = null` only if no other `AgentRun` on the same `taskId` is `"blocked"`.
- [x] Reject (`INVALID_STATE`) `AgentService.completeRunWithTransition` when completing a `"blocked"` run to `"awaiting_review"`.
- [x] Emit `"AgentRunApproved"` in `AgentService.approveRun`.

### 5. MCP Tool Routing & Schemas (`src/server/mcp.ts`)

- [x] Route all card types (including `"task"`) in `kanban_create_card` through `cardService.createCard`, emitting `CardCreated` and setting column `order`.
- [x] Add optional `blockerReason` to `agent_update_run` `inputSchema`.

### 6. Tests & Verification (`tests/services.test.ts`, `tests/acceptance.test.ts`)

- [x] Add unit tests in `tests/services.test.ts` covering bidirectional `blocked` sync, `blockerReason: "stale"` fix, multi-run guard, `INVALID_STATE` transitions, `AgentRunApproved`, and custom column stage resolution / `task_blocked`.
- [x] Add end-to-end acceptance tests in `tests/acceptance.test.ts` covering `kanban_create_card` unification, `agent_update_run` / `kanban_update_card` blocker sync, `agent_approve_run` activity event, and custom board column progression.
- [x] Run `pnpm typecheck`, `pnpm test`, and `pnpm build` and verify all pass.
