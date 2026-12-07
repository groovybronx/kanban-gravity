# Kanban Gravity — User Guide & Operating Manual

This guide explains how to operate **Kanban Gravity** inside Antigravity, configure custom pipeline stages and hybrid actions, and collaborate seamlessly with AI agents.

---

## 1. Opening & Navigating the Plugin

You can open Kanban Gravity in two ways:

1. **From Chat**: Ask the agent _"Open the Kanban Gravity board in the side pane"_ (or use any of the plugin's suggested prompts). The agent calls `open_kanban` and renders the interactive UI.
2. **From the Antigravity Sidebar**: Open Kanban Gravity in full-page (`global`) mode for a wide multi-column view.

### Interface Tabs

| Tab          | Best Surface           | Purpose                                                                                                                                   |
| :----------- | :--------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| **Pipeline** | Side Pane (`aux_pane`) | Compact vertical view with interactive stage telemetry bars, stage filter pills, action callout banner, and `←` / `→` quick-move buttons. |
| **Board**    | Full Page (`global`)   | Classic horizontal multi-column Kanban board with HTML5 drag-and-drop and WIP limit badges.                                               |
| **Actions**  | Both                   | Configure columns (name, color, order, WIP limit) and attach an **Agent Prompt** or **Shell Command** action to each stage.               |
| **History**  | Both                   | Inspect recent action runs (timestamps, target/command, exit codes, and captured stdout/stderr output).                                   |

> **Tip:** The UI automatically defaults to **Pipeline** when the viewport is narrow (`< 780px`, typical for the side pane) and **Board** when wider (`>= 780px`).

---

## 2. Managing Boards

- **Switch Boards**: Use the board selector dropdown in the header to switch between projects.
- **Create a Board**: Click **+ Board** (or the board settings button) to create a new board. Each board automatically derives a short key prefix (e.g., `KBG-01`, `KBG-02`) for card IDs.
- **Link a Workspace Path (`workspacePath`)**:
  - In **Board Settings**, set `workspacePath` to the absolute path of your project directory.
  - **Required for Shell Actions**: Any `shell_command` stage action executes inside this directory. If `workspacePath` is unset or inaccessible, shell actions will fail with an explicit error.

---

## 3. Working with Cards

### Creating & Editing Cards

- Click **+ Card** in the header (or inside a column) to create a card.
- Click any card to open the **Card Modal**, where you can edit:
  - **Title & Description**
  - **Priority** (`low`, `medium`, `high`, `urgent`)
  - **Tags** (comma-separated labels)
  - **Notes** (free-form implementation notes or agent summaries)
  - **Linked Files** (workspace-relative file paths relevant to the card)
  - **Checklist** (interactive sub-tasks with completion toggles)

### Moving Cards & WIP Limits

- **Side Pane (`Pipeline`)**: Use the `←` and `→` buttons on a card to advance or move it back one stage.
- **Full Page (`Board`)**: Drag and drop cards across columns.
- **WIP Limits**: Columns with a configured WIP limit display a counter (e.g., `2 / 3`) and highlight when the limit is reached or exceeded.

---

## 4. Stage-Linked Actions (Agent & Shell)

Every stage can have one configured action, triggered explicitly by clicking the action button on a card (e.g., **Refine Idea**, **Implement**, **Run Tests**).

### A. Agent Prompt Actions (`agent_prompt`)

Agent Prompt actions render a prompt template with the card's live data and send it to Antigravity:

- **`current` (Active Conversation)**: Sends the rendered prompt directly into your active chat via `sendMessage`.
- **`new` (Background / New Context)**: Dispatches the prompt to a new conversation context.
- **`context` (Model Context Pill)**: Attaches the rendered prompt as context (`updateModelContext`) without immediately triggering a reply.
- **Global Override**: Use the target selector in the header to temporarily override a stage's default target (`Column Default`, `Current`, `New`, or `Context`).
- **Full-Page (`global`) Fallback**: Because the standalone full-page view is not bound to an active chat thread, clicking an Agent Prompt action in `global` mode copies the rendered prompt to your clipboard so you can paste it into any conversation.

#### Available Template Variables

| Variable                  | Resolves To                                    |
| :------------------------ | :--------------------------------------------- |
| `{{card.id}}`             | Card identifier (e.g. `KBG-01`)                |
| `{{card.title}}`          | Card title                                     |
| `{{card.description}}`    | Card description (or `(no description)`)       |
| `{{card.priority}}`       | Priority level                                 |
| `{{card.tags}}`           | Comma-separated tags (or `(none)`)             |
| `{{card.notes}}`          | Card notes (or `(no notes)`)                   |
| `{{card.linkedFiles}}`    | Comma-separated linked file paths              |
| `{{card.checklist}}`      | Markdown checklist (`- [x] ...` / `- [ ] ...`) |
| `{{column.id}}`           | Current stage ID                               |
| `{{column.title}}`        | Current stage display title                    |
| `{{board.id}}`            | Board ID                                       |
| `{{board.name}}`          | Board name                                     |
| `{{board.description}}`   | Board description                              |
| `{{board.workspacePath}}` | Linked workspace directory path                |

### B. Shell Command Actions (`shell_command`)

Shell actions run a command server-side in the board's `workspacePath` (using `/bin/sh -c` on macOS/Linux or `cmd.exe /c` on Windows):

- **Timeout**: Enforces the configured `timeoutMs` so hung processes are terminated cleanly.
- **Output Capture**: Captures combined stdout/stderr up to **64 KiB** and records the exit code, duration, and output in the **History** tab.
- **Template Variables**: Shell commands also support `{{card.*}}`, `{{column.*}}`, and `{{board.*}}` placeholders.

---

## 5. Customizing Pipeline Stages

Open the **Actions** tab to customize your workflow:

1. **Edit a Stage**: Change its title, accent color, WIP limit, or order.
2. **Add / Remove Stages**: Add new stages or remove unused ones.
3. **Configure Stage Action**: Choose `None`, `Agent Prompt`, or `Shell Command`, set the button label, and edit the prompt/command template.
4. Click **Save** to persist your changes atomically.

---

## 6. Collaborating with Antigravity Agents

Kanban Gravity ships with the **`kanban-workflow`** skill so agents know how to work alongside your board:

- **Create ideas from chat**: _"Add a card to Backlog for refactoring the auth middleware."_
- **Execute & update**: When you trigger a stage action (e.g., _Draft Plan_ or _Implement_), the agent receives the card ID and context, performs the work, and can update `notes`, `checklist`, and `linkedFiles` via `kanban_update_card` before moving the card via `kanban_move_card`.
- **Refresh UI**: Calling `open_kanban` refreshes the side pane if you want to bring the board back into focus.

---

## 7. Data Storage & Troubleshooting

- **Storage Location**: All boards, columns, cards, and action histories are stored in `${PLUGIN_DATA}/boards.json` using atomic file writes and Zod schema validation.
- **Shell action fails with "Workspace path is not accessible"**: Open **Board Settings** and set `workspacePath` to an existing local directory.
- **Plugin changes not showing up after code edits**: Re-run `pnpm run build && pnpm run install:plugin` and reload the plugin/MCP server in Antigravity.
