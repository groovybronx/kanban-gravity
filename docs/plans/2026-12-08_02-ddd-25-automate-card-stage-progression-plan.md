# DDD-25 — Automate Card Stage and Status Progression During Agent Workflows

- **Card:** `DDD-25` (`Plan`, Priority: `high`)
- **Board:** `ddd` (`board-07902eea`)
- **Created:** `2026-12-08`
- **Status:** Completed (Merged in PR #4, `c7aeb6d`)

---

## 1. Context & Problem Statement

Currently, `AgentRun` lifecycle management in `src/server/services/AgentService.ts` and Kanban board stage transitions (`store.moveCard` in `src/server/store.ts`) operate independently:

1. `agent_start_run`, `agent_update_run`, `agent_complete_run`, and `approveRun` update `AgentRun` state without advancing the task card's `columnId` or `taskStatus`.
2. `store.moveCard` hardcodes `actor: "user"` in `TaskMoved` activity events, even when triggered by an AI agent via MCP.
3. `inferTaskStatusFromColumnId("deploy")` in `src/shared/defaults.ts` falls back to `"todo"` instead of `"review"`.
4. `plugin/skills/kanban-workflow/SKILL.md` and default column `promptTemplate` strings in `src/shared/defaults.ts` do not formalize stage progression across agent workflow phases (`Plan` -> `Develop` -> `Test` -> `UAT` -> `Deploy` -> `Complete`).

As a result, task cards frequently remain stale in `Backlog` or `Plan` after an agent starts or completes implementation.

---

## 2. Scope & Invariants

### In-Scope

- Synchronize `AgentRun` lifecycle (`agent_start_run`, `agent_complete_run`, `agent_report_blocker`) with guided/automatic task stage progression while preserving backward compatibility.
- Fix `inferTaskStatusFromColumnId` for `"deploy"` (`"review"`) and record accurate `actor` (`"agent"` vs `"user"`) in `TaskMoved` events.
- Update `plugin/skills/kanban-workflow/SKILL.md` and default `promptTemplate` instructions in `src/shared/defaults.ts` to formalize stage transitions across phases.

### Out-of-Scope

- **Never** auto-approve an `AgentRun` or auto-move a task to `Complete` (`done`) without human review (`AGENTS.md` §4.3).
- No proactive agent wakeup from the MCP server (Antigravity host constraint).
- No automatic deletion or archiving of cards.

### Assumptions

- `taskStatus` (`todo`, `preparing`, `in_progress`, `review`, `done`) and `AgentRun.status` (`queued`, `running`, `awaiting_review`, `approved`, `failed`, `blocked`) remain decoupled domain concepts.
- Boards may use default columns (`backlog`, `plan`, `develop`, `test`, `uat`, `deploy`, `complete`) or custom columns; missing target columns must degrade gracefully.

---

## 3. Edge Cases & Guardrails

1. **Custom or missing columns:** If the target column (e.g., `develop` or `test`) does not exist on the board, skip the move cleanly (no-op) and surface an informative note in the MCP output instead of failing the run.
2. **No-downgrade guard:** If a task is already further ahead in the pipeline (`targetColumn.order <= currentColumn.order`, e.g., already in `test`, `uat`, or `deploy`), starting a follow-up run must not move it backwards to `develop` unless explicitly moved via `kanban_move_card`.
3. **Failed or blocked runs:** `agent_complete_run(status="failed")` or `agent_report_blocker` must never advance the card to `test`/`uat`; keep the current column.
4. **WIP limits:** If the target column has reached or exceeded `wipLimit`, allow the move (matching `store.moveCard` behavior) and include a clear warning in the MCP response and/or transition metadata.
5. **Multi-run concurrency:** Avoid column oscillation when multiple runs exist on the same task or when retrying after a failed run.
6. **Non-task or archived cards:** Continue rejecting `AgentRun` and column-move operations on `idea`, `note`, or archived cards.

---

## 4. Implementation Plan

### Step 1 — Shared Status Mapping & Actor-Aware Move Logic

- [x] Update `inferTaskStatusFromColumnId` in `src/shared/defaults.ts` so `"deploy"` maps to `"review"`.
- [x] Extend `MoveCardInput` in `src/server/store.ts` with optional `actor?: string` (default `"user"`) and record it in `TaskMoved` activity events.
- [x] Extract a reusable in-transaction helper (usable by both `store.moveCard` and `AgentService`) that moves a task card, normalizes column orders, infers `taskStatus`, emits `TaskMoved` with `actor`, and reports `wipLimit` exceeded warnings.

### Step 2 — Automatic Stage Progression in `AgentService`

- [x] Add `autoAdvance?: boolean` (default `true`) to `StartAgentRunInput` and `CompleteAgentRunInput` in `src/server/services/AgentService.ts`.
- [x] On `startRun`: when `autoAdvance !== false`, advance tasks in columns ordered before `develop` (e.g., `backlog`, `plan`) to `develop` (`taskStatus: "in_progress"`), with `actor: "agent"`.
- [x] On `completeRun`: when `autoAdvance !== false` and `status === "awaiting_review"`, advance tasks in columns ordered before `test` (`backlog`, `plan`, `develop`) to `test` (`taskStatus: "review"`), with `actor: "agent"`. Never advance on `status === "failed"` and never target `complete`/`done`.
- [x] Ensure `reportBlocker` keeps the current column untouched while setting `card.blocked = true`.
- [x] Return structured `stageTransition` metadata (`moved`, `fromColumnId`, `toColumnId`, `reason` / `warning`) alongside `run` for MCP response formatting.

### Step 3 — MCP Gateway Integration

- [x] Update `agent_start_run` and `agent_complete_run` schemas in `src/server/mcp.ts` to accept optional `autoAdvance?: boolean`.
- [x] Include stage transition details (and any WIP-limit or missing-column notices) in the MCP text output for `agent_start_run` and `agent_complete_run`.
- [x] Pass `actor: "agent"` from `kanban_move_card` when invoked via MCP.

### Step 4 — Prompts & Workflow Skill Alignment

- [x] Update default `promptTemplate` entries in `src/shared/defaults.ts` (`Refine Idea`, `Draft Plan`, `Implement`, `Run & Fix Tests`, `UAT Checklist`, `Prepare Release`) to explicitly instruct agents on stage progression.
- [x] Update `plugin/skills/kanban-workflow/SKILL.md` to document automatic `AgentRun` stage progression, `autoAdvance` opt-out, and explicit `kanban_move_card` usage for manual/non-run phases (`Plan`, `UAT`, `Deploy`, `Complete`).

### Step 5 — Tests & Verification

- [x] Add unit tests for `inferTaskStatusFromColumnId("deploy")` -> `"review"`.
- [x] Verify existing tests in `tests/mcp.test.ts` and `tests/acceptance.test.ts` remain green.
- [x] Add integration tests (implemented in `tests/services.test.ts` and `tests/acceptance.test.ts`) covering:
  - `backlog`/`plan` -> `develop` on `agent_start_run` (`actor: "agent"` in `TaskMoved`).
  - `develop` -> `test` on `agent_complete_run(status="awaiting_review")`.
  - Opt-out via `autoAdvance: false`.
  - No-downgrade guard when card is already in `uat`/`deploy`.
  - No-op with notice when target column is missing on a custom board.
  - No progression on `agent_complete_run(status="failed")` or `agent_report_blocker`.
  - WIP limit warning when target column reaches `wipLimit`.
- [x] Run `pnpm typecheck`, `pnpm test`, and `pnpm build` and confirm all checks pass.

---

## 5. Risks & Mitigations

| Risk                                                                           | Impact                                  | Mitigation                                                                                                 |
| :----------------------------------------------------------------------------- | :-------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| Existing tests expect `agent_start_run`/`agent_complete_run` not to move cards | Test regressions                        | Audit `tests/mcp.test.ts` and `tests/acceptance.test.ts` assertions; support `autoAdvance: false` opt-out. |
| Custom boards missing `develop` or `test` columns                              | `COLUMN_NOT_FOUND` errors breaking runs | Graceful no-op with informative notice when target column is absent.                                       |
| Follow-up run on a card in `uat`/`deploy` moving it backwards                  | Loss of pipeline state                  | Strict `column.order` comparison (`targetColumn.order > currentColumn.order`).                             |
| Silent WIP limit overflow                                                      | User confusion                          | Surface explicit WIP warning in MCP response and transition metadata.                                      |
| Bypassing human review                                                         | Premature `done` / `approved` state     | Hard server-side guardrail: never auto-target `complete`/`done` or `approved`.                             |
