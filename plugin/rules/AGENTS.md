# Kanban Gravity — Agent Rules

## 1. Purpose & Activation

- Engage Kanban Gravity when orienting in a project, planning or implementing tracked tasks, capturing ideas/notes, proposing architectural decisions, or handling UI-dispatched prompts containing markers such as `(Run: run-...)`, `instruction_acknowledge(...)`, or board card IDs (`<PREFIX>-<N>`).
- Load the `kanban-workflow` skill for multi-step project or task workflows.
- Skip Kanban tool calls on trivial or unrelated chat questions.

## 2. Dynamic Column & Role Architecture (Zero Hardcoded Stages)

- Boards may use `simple`, `advanced`, or fully customized column layouts. Never assume fixed column names or counts.
- Automated stage transitions resolve targets by `Column.role` (`backlog | active | review | done`) and `column.order`, moving strictly forward and never entering a `role: "done"` column.
- Never guess a `columnId` when calling `kanban_move_card` or `kanban_create_card`: inspect the board's actual columns first via `project_get_overview` (`pipeline`) or `kanban_get_board`.
- Pass `autoAdvance: false` to `agent_start_run` and `agent_complete_run` during discovery, refinement, planning, or in-stage verification runs that must remain in their current column.

## 3. Three Independent State Dimensions & Eligibility

- Never conflate:
  - **Task business status** (`TaskStatus`: `todo | preparing | in_progress | review | done`, with `card.blocked` as a separate boolean),
  - **Agent execution status** (`AgentRunStatus`: `queued | running | blocked | awaiting_review | approved | failed`),
  - **Instruction delivery status** (`PendingInstructionStatus`: `queued | sending | delivered | delivery_unknown | acknowledged | failed`).
- At most one active run (`queued | running | blocked`) is allowed per `(boardId, taskId)`.
- `delivery_unknown` instructions are never auto-resent and are excluded from `instruction_get_pending` and `project_get_context`.
- Only non-archived `type: "task"` cards (`archivedAt === null`) are eligible for `kanban_move_card`, `AgentRun` tools, and `git_link_card`. Restore archived cards first with `kanban_update_card({ cardId, restore: true })`.

## 4. Data Integrity & Hygiene

- On `kanban_update_card`, omitted fields are preserved, **but passing `tags`, `linkedFiles`, or `checklist` replaces the entire stored array**. Always read current arrays first (`card_get` or a fresh `activeTask` from `project_get_context`) and merge before updating.
- Search with `card_search` / `knowledge_search` before creating cards or proposing decisions to prevent duplicates.
- Prefer `card_archive` over deletion so project history and links are preserved.

## 5. Human-in-the-Loop (HITL) & Visibility Boundaries

- **Never** move a task into a terminal `role: "done"` column, create or convert tasks into a `role: "done"` column (check `pipeline` / `columnId` first if the board's default first column could be terminal), or set `taskStatus: "done"` without explicit user confirmation.
- Decisions created via `knowledge_propose_decision` always start as `proposed` and require human approval; never treat `proposed`, `rejected`, or `superseded` decisions as approved project rules.
- **Never** attempt to call the 16 `["app"]`-only UI-exclusive tools:
  - Board admin: `kanban_create_board`, `kanban_update_board`, `kanban_delete_board`, `kanban_save_columns`, `kanban_pick_workspace`
  - Destructive / shell: `kanban_delete_card`, `kanban_record_action_run`, `kanban_run_shell_action`
  - Instruction transport: `instruction_mark_sending`, `instruction_mark_delivered`, `instruction_mark_delivery_unknown`, `instruction_fail`
  - Decision governance: `knowledge_approve_decision`, `knowledge_reject_decision`, `knowledge_supersede_decision`
  - Run approval: `agent_approve_run`
