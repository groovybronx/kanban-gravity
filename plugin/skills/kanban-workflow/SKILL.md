---
name: kanban-workflow
description: >-
  Proactively use Kanban Gravity whenever starting work on a project, picking up
  or implementing a task, checking pending instructions or project decisions,
  linking Git branches/commits, or reporting progress. Provides the autonomous
  execution loop for session start, AgentRun tracking, checklist/card updates,
  and decision proposals.
---

# Kanban Gravity Autonomous Workflow

Follow this deterministic loop whenever collaborating on a project tracked in Kanban Gravity. Every tool accepts an optional `boardId` (defaults to the active board).

## 1. Session Start (Always First)

1. Call `project_get_context({ boardId?, taskId?, tokenBudget? })` to load approved decisions, pinned reference notes, active runs, and the target task.
2. Call `instruction_get_pending({ boardId? })` to check queued or delivered user instructions.
3. If the board has a `workspacePath`, call `git_get_status({ boardId? })` to inspect branch, dirty files, and recent commits (skip gracefully if Git is unavailable).

## 2. Task Pickup & 7-Stage Pipeline

Tasks flow through 7 stages: `Backlog` -> `Plan` -> `Develop` -> `Test` -> `UAT` -> `Deploy` -> `Complete`.

- **Ideas & Notes**: Exploratory concepts belong in `type: "idea"` (`card_convert` promotes ready ideas to tasks); durable specs belong in `type: "note"` (`pinned: true` surfaces them in `project_get_context`).
- **Start Implementation (`agent_start_run`)**: Before editing code for a task, call `agent_start_run({ boardId?, taskId, runId?, summary?, gitBranch?, autoAdvance? })`.
  - If the UI injected a `runId` in the prompt, pass it so the existing queued run is promoted rather than duplicated.
  - Starting a run automatically advances `backlog`/`plan` tasks to `develop` (`taskStatus: "in_progress"`), unless `autoAdvance: false`.
  - Use `git_link_card({ cardId, linkCurrentBranch: true, runId? })` when working on a feature branch.

## 3. Execution, Progress & Decisions

- **Track Progress**: Call `agent_update_run({ runId, summary?, touchedFiles?, gitBranch?, gitCommitSha? })` at meaningful milestones.
- **Update Cards Safely**: Before updating `linkedFiles` or `checklist` with `kanban_update_card`, call `card_get({ cardId })` so existing items are preserved. Omit `checklist`, `description`, or `notes` when you do not intend to replace them.
- **Persist Plans**: When drafting a plan in `Plan`, save it to `docs/plans/YYYY-MM-DD_NN-<slug>-plan.md` (or a linked `note` if no workspace is linked), append the path to `linkedFiles`, and add a summary via `conversation_add_message`.
- **Propose Decisions**: When making an architectural or design choice, call `knowledge_propose_decision({ title, description?, rationale?, category?, linkedCardIds? })`. Decisions always start as `proposed` and require human approval.
- **Blockers**: If stuck on an external dependency or ambiguity, call `agent_report_blocker({ taskId, runId?, blockerReason })`.

## 4. Completion & Strict HITL Gate

- **Finish Run**: When implementation and checks pass, call `agent_complete_run({ runId, status: "awaiting_review", summary, result?, touchedFiles? })`. This syncs `touchedFiles` to `linkedFiles` and auto-advances `develop` -> `test`.
- **Acknowledge Instructions**: Call `instruction_acknowledge({ instructionId, status: "acknowledged" })` for every pending instruction you handled.
- **Human-in-the-Loop (HITL) Invariants**:
  - **Never** move a task to `Complete` (`taskStatus: "done"`) without explicit user confirmation.
  - **Never** auto-approve `Decision` records (`agent_approve_run` and `knowledge_approve_decision` are human actions).

## 5. Token Budget & Anti-Duplication Rules

- Search with `card_search({ query?, type?, tags? })` before calling `kanban_create_card` to avoid duplicate cards.
- Use `card_archive({ cardId })` instead of deleting so project history is preserved.
- Keep `project_get_context` calls scoped (`taskId` + reasonable `tokenBudget`) and prefer `card_get` for single-card inspection.
- Call `open_kanban({ boardId? })` only when the user asks to view the board or after major UI-visible changes.
