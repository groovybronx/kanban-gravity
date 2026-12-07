---
name: kanban-workflow
description: >-
  Collaborate with the user on their Kanban Gravity pipeline board: open the
  side-pane UI, add ideas, update card checklists/notes/linked files, and move
  cards across Backlog → Plan → Develop → Test → UAT → Deploy → Complete.
---

# Kanban Gravity Workflow

Use the `kanban-gravity_kanban` MCP tools to inspect and update the user's Kanban boards alongside the interactive side-pane UI.

## Available Tools

- `open_kanban({ boardId? })`: Opens or refreshes the Kanban Gravity UI in the side pane (`aux_pane`) or full-page (`global`) view. Call this when the user asks to view or open their Kanban board, or after major updates so the side pane reflects the latest state.
- `kanban_list_boards({})`: Lists all boards and their card/column counts.
- `kanban_get_board({ boardId? })`: Reads full board details including columns, stage actions, cards, checklists, linked files, and recent action history.
- `kanban_create_card({ boardId?, columnId?, title, description?, priority?, tags?, linkedFiles?, checklist?, notes? })`: Creates a new idea card (defaults to the first stage, typically `backlog`).
- `kanban_move_card({ boardId?, cardId, targetColumnId, targetOrder? })`: Moves a card to another stage or reorders it.
- `kanban_update_card({ boardId?, cardId, ... })`: Updates card metadata, checklist completion, notes, or linked workspace files.
- `kanban_delete_card({ boardId?, cardId })`: Deletes a card (confirm with the user before deleting cards they did not explicitly ask to remove).

## Best Practices

1. When a user dispatches a stage action prompt from a Kanban card (for example, _Refine Idea_, _Draft Plan_, _Implement_, _UAT Checklist_), keep the card ID in mind. Once the requested step is done, offer (or proceed if asked) to update the card's `notes`, `checklist`, or `linkedFiles` via `kanban_update_card` and advance it to the next stage via `kanban_move_card`.
2. After mutating the board from chat, call `open_kanban` only if the user wants the side pane opened or refreshed in view.
3. Never delete a card or overwrite custom stage notes without clear user intent.
