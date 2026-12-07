---
name: kanban-workflow
description: >-
  Collaborate with the user on their Kanban Gravity project companion: inspect
  project overview and context, manage ideas, notes, and tasks, exchange
  messages and acknowledge pending instructions, propose decisions, and track
  agent execution runs.
---

# Kanban Gravity Workflow

Use the `kanban-gravity` MCP tools to collaborate with the user alongside the interactive side-pane (`aux_pane`) and full-page (`global`) UI.

## 1. Project Context & Overview

- `open_kanban({ boardId? })`: Opens or refreshes the Kanban Gravity UI in the side pane or full-page view. Call this when the user asks to view the board or after major updates when the UI is in view.
- `project_get_overview({ boardId? })`: Returns high-level metrics (task/idea/note counts, blocked tasks, active agent runs, pending instructions, proposed decisions, and recent activity).
- `project_get_context({ boardId?, taskId? })`: Builds a structured context bundle with approved decisions, pinned notes, the active task, linked cards, recent messages, pending instructions, and active runs. **Call this before starting work on a task.**

## 2. Cards: Ideas, Notes & Tasks

- `card_get({ boardId?, cardId })`: Fetches full details for an idea, note, or task.
- `card_search({ boardId?, type?, query?, tags?, category?, includeArchived?, pinnedOnly?, blockedOnly? })`: Searches cards across the project.
- `card_archive({ boardId?, cardId, actor? })`: Archives a card while preserving project history. **Always prefer `card_archive` over `kanban_delete_card`.**
- `card_link({ boardId?, sourceCardId, targetCardId })`: Creates a bidirectional link between two cards (e.g., linking a note or idea to a task).
- `card_convert({ boardId?, ideaId, tasks, actor? })`: Converts an idea into one or more tasks while preserving the original idea and linking them.
- Legacy/board tools (`kanban_list_boards`, `kanban_get_board`, `kanban_create_card`, `kanban_move_card`, `kanban_update_card`, `kanban_delete_card`) remain available for board-level pipeline operations.

## 3. Conversations & Pending Instructions

- `conversation_get({ boardId?, cardId?, conversationId? })`: Reads project-wide or card-scoped discussion messages.
- `conversation_add_message({ boardId?, cardId?, conversationId?, authorType?, content, metadata? })`: Posts a message to a project or card thread (`authorType` defaults to `"agent"`).
- `instruction_get_pending({ boardId?, includeDelivered? })`: Checks for queued or delivered instructions sent from the UI while the agent was unavailable.
- `instruction_acknowledge({ boardId?, instructionId, actor? })`: Marks a pending instruction as `acknowledged` once you have received and read it. **Never** claim an instruction is executed merely because it was queued.
- `instruction_queue({ boardId?, taskId?, conversationId?, content, actor? })`: Queues a follow-up instruction for durable tracking.

## 4. Project Knowledge & Decisions

- `knowledge_search({ boardId?, query?, status? })`: Searches project decisions and active notes.
- `knowledge_propose_decision({ boardId?, title, description?, rationale?, proposedBy?, tags? })`: Proposes an architectural or product decision. Decisions always start as `proposed` and require explicit human approval in the UI.

## 5. Agent Execution Tracking

- `agent_start_run({ boardId?, taskId, agentSessionId?, conversationId?, summary? })`: Records the start of work on a task (`running`).
- `agent_update_run({ boardId?, runId, status?, summary?, touchedFiles?, error? })`: Updates progress and touched files during execution.
- `agent_complete_run({ boardId?, runId, status?, summary, result?, error?, touchedFiles? })`: Completes a run (defaults to `awaiting_review` for human review, or `failed`).
- `agent_report_blocker({ boardId?, runId?, taskId, blockerReason, summary? })`: Marks a task (and optional active run) as `blocked` when human input or an external dependency is needed.

## Best Practices

1. Start task work by calling `project_get_context` and `instruction_get_pending` (and `instruction_acknowledge` for any instructions you pick up).
2. Track significant implementation work with `agent_start_run` → `agent_update_run` → `agent_complete_run` (or `agent_report_blocker` if stuck).
3. Never delete cards, overwrite custom notes, or assume a proposed decision is approved without explicit human confirmation.
