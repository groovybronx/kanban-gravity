---
name: kanban-workflow
description: >-
  Proactively use Kanban Gravity whenever orienting in a project, picking up or
  implementing a task, capturing ideas or notes, checking pending instructions or
  decisions, linking Git branches/commits, or reporting progress. Provides the
  role-based operational runbook for efficient, live Kanban collaboration.
---

# Kanban Gravity Operational Workflow

Every tool accepts an optional `boardId` (omitting it targets `store_meta.active_board_id`).

## 1. Context-Aware Entry (Optimized, Zero Redundancy)

Choose the entry pattern that matches how the session started:

- **UI-dispatched prompt**:
  - **Stage action with `(Run: run-...)`**: Pass the dispatched `boardId` (if present in the prompt) and `runId` to `agent_start_run({ boardId?, taskId, runId, ... })` (use `autoAdvance: false` for planning, refinement, or in-stage verification runs) in parallel with `project_get_context({ boardId?, taskId, tokenBudget: 5000 })` when you need `approvedDecisions`, `pinnedNotes`, or `linkedCards`. Check `alreadyActive` before proceeding so you never duplicate work on an already-running task.
  - **Delivered instruction with `instruction_acknowledge(...)` (no `runId`)**: Read the instruction and inspect context (`project_get_context({ boardId?, taskId?, tokenBudget: 5000 })`) first. Only call `agent_start_run` if the instruction actually asks you to implement or execute a tracked task; for clarifications or note updates, handle them directly and call `instruction_acknowledge({ boardId?, instructionId, actor: "agent" })`.
  - When `taskId` is passed to `project_get_context`, `pendingInstructions` is filtered to that task (plus board-wide instructions); call `instruction_get_pending({ boardId? })` only if you also need pending instructions for other tasks.
- **Chat-initiated session**:
  - Call `project_get_context({ tokenBudget: 5000 })` as the single primary entry call (returns `project`, `activeTask`, `approvedDecisions`, `pinnedNotes`, `activeAgentRuns`, `pendingInstructions`, `recentMessages`, `recentActivity`).
  - Call `project_get_overview({ boardId? })` when you need the board's real column topology (`pipeline: [{ columnId, title, count }]`) or dashboard counts.
  - Call `kanban_list_boards({})` only when disambiguating multiple boards or verifying `activeBoardId`.
  - Call `git_get_status({ boardId?, commitLimit? })` when inspecting `board.workspacePath` Git state via MCP (skip gracefully if `available: false`).

## 2. Role-Based Workflows (Custom-Column Safe)

All automated transitions follow `Column.role` (`backlog | active | review | done`) and `column.order`, never hardcoded column names.

### Ideation & Reference Notes

- Search first (`card_search`, `knowledge_search`). Capture exploratory concepts as `type: "idea"` (`inbox` -> `exploring` -> `planned`) and batch-promote ready ideas into linked tasks with `card_convert({ ideaId, tasks, actor: "agent" })`.
- Store durable specs or non-decision references as `type: "note"` with `kanban_create_card` followed by `kanban_update_card({ cardId, pinned: true })` (`kanban_create_card` does not accept `pinned` directly) so they surface in `project_get_context`.

### Refinement & Planning on a Task

- Pass `autoAdvance: false` to both `agent_start_run` and `agent_complete_run` so the task stays in its current column until the plan is approved.
- Persist plans to `docs/plans/YYYY-MM-DD_NN-<slug>-plan.md` (or a linked `note` via `card_link` if no workspace is linked), safely merge the path into `linkedFiles`, and post a concise summary via `conversation_add_message`.

### Implementation (`role: "active"` -> `role: "review"`)

1. **Start**: Call `agent_start_run({ boardId?, taskId, runId?, summary? })` (auto-advances forward to the board's `role: "active"` execution column). Check `alreadyActive` in the response—if `true` when picking up from chat, inspect the existing active run before editing so two sessions do not duplicate work. When on a feature branch, link it with `git_link_card({ boardId?, cardId, linkCurrentBranch: true, runId, actor: "agent" })`.
2. **Live milestones**: Keep the Side Pane informative at meaningful milestones with `agent_update_run({ runId, summary?, touchedFiles? })`, safe `checklist` updates (`kanban_update_card`), `knowledge_search` -> `knowledge_propose_decision` for durable architecture choices, or `agent_report_blocker` + `conversation_add_message` immediately when blocked.
3. **Completion (sequence Git linking before completion)**: Once verification checks pass:
   - First, if commits were created, call `git_link_card({ boardId?, cardId, runId, commitShas, linkModifiedFiles: true, actor: "agent" })` so Git-verified `card.gitCommits` and `gitCommitSha` are recorded before run completion (do **not** run it in parallel with `agent_complete_run`, which could overwrite `touchedFiles` or `gitCommitSha`).
   - Then, batch `agent_complete_run({ boardId?, runId, status: "awaiting_review", summary, result?, touchedFiles? })` (captures Git HEAD if not already set, syncs `touchedFiles` -> `card.linkedFiles`, and auto-advances forward to `role: "review"`) with `instruction_acknowledge({ boardId?, instructionId, actor: "agent" })` for every handled instruction.

### Review Stages (`role: "review"`) & Terminal Gate (`role: "done"`)

- Execute tests, UAT, or release prep inside the board's custom `review` columns (`autoAdvance: false` if staying in stage, or inspect `pipeline` via `project_get_overview` before any user-authorized `kanban_move_card`).
- **Caution on UI approval:** The UI's **Approve** button (`agent_approve_run`) always advances an unblocked task by one column (`+1`, including into `role: "done"`). Warn the user before they approve a run if the next column is terminal and the task is not ready to close.
- Stop before any `role: "done"` column until explicit human confirmation.

## 3. Critical-Path Tool Signatures

| Tool                      | Required Args             | Key Optional Args & Notes                                                                                                                         |
| :------------------------ | :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| `project_get_context`     | —                         | `boardId`, `taskId`, `tokenBudget` (`int > 0`). Includes `pendingInstructions`.                                                                   |
| `project_get_overview`    | —                         | `boardId`. Exposes real `pipeline: [{ columnId, title, count }]`.                                                                                 |
| `agent_start_run`         | `taskId`                  | `boardId`, `runId`, `status` (`"queued" \| "running"`), `summary`, `autoAdvance`, `gitBranch`, `gitCommitSha`.                                    |
| `agent_update_run`        | `runId`                   | `boardId`, `status` (`"queued" \| "running" \| "blocked"`), `summary`, `touchedFiles`, `blockerReason`, `error`.                                  |
| `agent_complete_run`      | `runId`, `summary`        | `boardId`, `status` (`"awaiting_review" \| "failed"`), `result`, `error`, `touchedFiles`, `autoAdvance`.                                          |
| `agent_report_blocker`    | `taskId`, `blockerReason` | `boardId`, `runId`, `summary`. Blocks both run and task card.                                                                                     |
| `kanban_update_card`      | `cardId`                  | `boardId`, `title`, `description`, `priority`, `tags`, `linkedFiles`, `checklist`, `notes`, `blocked`, `restore`. Arrays replace existing values. |
| `git_link_card`           | `cardId`                  | `boardId`, `runId`, `linkCurrentBranch`, `commitShas`, `linkModifiedFiles`, `files`, `actor`. Verifies `commitShas` via Git.                      |
| `instruction_acknowledge` | `instructionId`           | `boardId`, `actor` (default `"agent"`). Idempotent.                                                                                               |

## 4. Reference Documentation

Load these references on demand when full contracts or edge-case rules are needed:

- [references/mcp-tools.md](references/mcp-tools.md) — Complete contracts, Zod bounds, return payloads, and error codes for all 26 `["model", "app"]` tools + list of 16 `["app"]`-only tools.
- [references/states-and-transitions.md](references/states-and-transitions.md) — `taskStageTransition.ts` custom-column resolution, all 3 state machines, concurrency, `project_get_context` packing, and Git verification rules.
- [references/playbooks.md](references/playbooks.md) — Role-agnostic JSON playbooks for parallel batching, `autoAdvance: false` planning, custom review flows, and blocker recovery.
