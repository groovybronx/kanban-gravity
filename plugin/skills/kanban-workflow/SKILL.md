---
name: kanban-workflow
description: >-
  Collaborate with the user on their Kanban Gravity project companion: inspect
  project overview and context, manage ideas, notes, and tasks, exchange
  messages and acknowledge pending instructions, propose decisions, and track
  agent execution runs.
---

# Kanban Gravity Workflow

Use the `kanban-gravity` MCP tools to collaborate with the user across all features of the side-pane (`aux_pane`) and full-page (`global`) companion UI.

---

## 1. Multi-Board Navigation & Project Context

- **Boards (`boardId`)**: Every tool accepts an optional `boardId` (defaults to the active board). Call `kanban_list_boards({})` to discover all projects/boards, and `kanban_get_board({ boardId? })` to inspect columns, cards, and active state without changing the user's active board.
- **UI Refresh**: Call `open_kanban({ boardId? })` when the user asks to open/view the board or after major updates when the UI is visible.
- **Overview**: Call `project_get_overview({ boardId? })` for a quick health snapshot (active task/idea/note counts, pipeline column counts, blocked tasks, active agent runs, pending instructions, proposed decisions, and recent activity).
- **Context Bundle**: **Always call `project_get_context({ boardId?, taskId? })` before starting work on a task.** It bundles approved decisions, pinned reference notes, the target task, linked cards, recent conversation messages, pending instructions, and active runs.

---

## 2. Ideas & Notes Library

Ideas and notes live in **Ideas & Notes** and **never** clutter the Kanban Board columns.

- **Capturing Ideas (`type: "idea"`)**: Use `kanban_create_card({ type: "idea", title, description?, priority?, tags? })` for exploratory concepts, hypotheses, or future enhancements. Update `ideaStatus` (`inbox` -> `exploring` -> `planned`) via `kanban_update_card`.
- **Converting Ideas to Tasks**: When an idea is ready for execution, call `card_convert({ boardId?, ideaId, tasks: [{ title, description?, columnId?, priority?, tags?, acceptanceCriteria? }] })`. This creates one or more `task` cards on the Board while keeping the original idea intact (`ideaStatus: "converted"`) and bidirectionally linked.
- **Durable Reference Notes (`type: "note"`)**: Use `kanban_create_card({ type: "note", title, description, tags?, pinned?: true })` to record architecture specs, conventions, or findings. Setting `pinned: true` (or `favorite: true`) surfaces the note in `project_get_context`.
- **Linking & Searching**:
  - `card_search({ boardId?, type?, query?, tags?, category?, includeArchived?, pinnedOnly?, blockedOnly? })`: Find cards across the project.
  - `card_link({ boardId?, sourceCardId, targetCardId })`: Link related ideas, notes, and tasks bidirectionally.
  - `card_get({ boardId?, cardId })`: Read full card details, checklist, notes, and links.
- **Archiving (Never Delete)**: `kanban_delete_card` is UI-only. Agents must use `card_archive({ boardId?, cardId, actor? })` to archive obsolete cards while preserving history.

---

## 3. Kanban Board & Task Execution

Tasks (`type: "task"`) flow through the Board pipeline stages (e.g., `Backlog` -> `Plan` -> `Develop` -> `Test` -> `UAT` -> `Complete`).

- **Creating & Updating Tasks**: When calling `kanban_create_card` or `kanban_update_card` for a task, populate:
  - `title`: Concise, action-oriented summary (max 200 chars).
  - `description`: Problem context, scope, and goal.
  - `notes`: Explicit acceptance criteria, edge cases, and verification steps.
  - `priority`: `low` | `medium` | `high` | `critical`.
  - `tags`: 1–4 short lowercase labels (e.g., `["mcp", "storage"]`).
  - `linkedFiles`: Project-relative paths to affected files (e.g., `["src/server/store.ts"]`).
  - `checklist`: Actionable sub-steps (`{ id, text, done }`).
  - **Preserve Array Fields**: `kanban_update_card` replaces `checklist`, `linkedFiles`, and `tags` when provided. Always call `card_get` first to inspect existing items and omit any array field you do not intend to replace.
- **Persisting Plans (`Draft Plan`)**: When drafting an implementation plan for a card, save it to `docs/plans/YYYY-MM-DD_NN-<card-slug>-plan.md` (or as a linked `note` card if no workspace is linked), append the path to `linkedFiles` without overwriting `checklist`, and log a summary via `conversation_add_message`.
- **Moving Tasks**: Use `kanban_move_card({ boardId?, cardId, targetColumnId, targetOrder?, actor?: "agent" })` to advance a task between stages (automatically updates `taskStatus` to match the target stage). Pass `actor: "agent"` for agent-initiated moves.
  - **Never** move a task to `complete` (`done`) without explicit human confirmation.
- **Stage Actions**: Columns may have user-configured `agent_prompt` or `shell_command` actions triggered from the UI. `shell_command` execution (`kanban_run_shell_action`) and column editing (`kanban_save_columns`) are UI-only.

---

## 4. Conversations & Asynchronous Instructions

Kanban Gravity separates **project-general** threads (`conversationId: "project:general"`, `cardId: null`) from **task/idea-scoped** threads (`conversationId: "card:<cardId>"`, `cardId: "<cardId>"`).

- **Reading & Posting**:
  - `conversation_get({ boardId?, cardId?, conversationId? })`: Read messages for a specific card or `"project:general"`.
  - `conversation_add_message({ boardId?, cardId?, conversationId?, authorType?, content, metadata? })`: Post progress updates, questions, or summaries (`authorType` defaults to `"agent"`).
- **Pending Instruction Queue**: Because Antigravity cannot wake an idle agent from a background MCP server, instructions sent from the UI while you were unavailable are stored in the pending queue:
  1. Call `instruction_get_pending({ boardId?, includeDelivered? })` to fetch `queued`, `delivered`, and `failed` instructions.
  2. Call `instruction_acknowledge({ boardId?, instructionId, actor? })` as soon as you pick up an instruction.
  3. **Never** claim an instruction is executed merely because it was queued or delivered—execute the work first, then report results.
  4. Use `instruction_queue({ boardId?, taskId?, conversationId?, content, actor? })` only if you need to queue a follow-up instruction for durable tracking.

---

## 5. Project Knowledge & Decisions

- **Search Knowledge**: Call `knowledge_search({ boardId?, query?, status? })` to inspect past architectural/product decisions (`proposed`, `approved`, `rejected`, `superseded`) and active notes.
- **Propose Decisions**: Call `knowledge_propose_decision({ boardId?, title, description?, rationale?, proposedBy?, tags? })` whenever an architectural choice or trade-off should be recorded.
- **Human Approval Rule**: Proposed decisions **always** start as `proposed` and can only be `approved`, `rejected`, or `superseded` by the user in the UI. Never assume a proposed decision is approved without confirmation.

---

## 6. Agent Execution Tracking (`AgentRun`)

Track significant implementation work on a **task** (runs cannot be started on ideas, notes, or archived cards):

1. **Start**: `agent_start_run({ boardId?, taskId, agentSessionId?, conversationId?, summary?, autoAdvance? })` -> creates a `running` run and automatically advances tasks in `backlog`/`plan` to `develop` (`taskStatus: "in_progress"`), unless `autoAdvance: false` or the task is already further ahead.
2. **Progress**: `agent_update_run({ boardId?, runId, status?, summary?, touchedFiles?, error? })` -> updates `summary`, `touchedFiles`, or status (`queued` | `running` | `blocked`).
3. **Complete**: `agent_complete_run({ boardId?, runId, status?, summary, result?, error?, touchedFiles?, autoAdvance? })` -> transitions to `awaiting_review` (default) or `failed`.
   - When `status` is `awaiting_review`, tasks in `backlog`/`plan`/`develop` automatically advance to `test` (`taskStatus: "review"`), unless `autoAdvance: false`, another run is still active on the task, or the column is missing. Failed runs never advance the card.
   - `AgentRun` status is independent of `taskStatus`: completing a run does **not** mark the task `done` (`complete`) or auto-approve the run. Only the user can approve a run in the UI (`Approve` / `Request changes`).
4. **Blockers**: If stuck on missing input, credentials, or external dependencies, call `agent_report_blocker({ boardId?, runId?, taskId, blockerReason, summary? })` to flag both the task and the active run as `blocked` without advancing the column.
