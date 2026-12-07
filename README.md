# Kanban Gravity

**Kanban Gravity** is an Antigravity **MCP App** UI plugin that embeds an adaptive, glassmorphic Kanban pipeline board directly inside Antigravity's **side pane (`aux_pane`)** and **full-page sidebar (`global`)**, with stage-linked **Agent Prompt** and **Shell Command** actions.

Designed for human-in-the-loop software delivery, it lets you and your Antigravity agents collaborate on the same persistent boards—tracking ideas from initial backlog refinement all the way to deployment and retrospective.

---

## Key Features

- **Adaptive Dual-Surface UI**
  - **Side Pane (`aux_pane`)**: Compact **Pipeline** view featuring interactive stage telemetry bars, a stage-action callout banner, stage filter pills, and one-click `←` / `→` card progression.
  - **Full Page (`global`)**: Horizontal multi-column **Board** view with HTML5 drag-and-drop, WIP limit indicators, and full-width stage management.
  - **Native Theme Sync**: Automatically matches Antigravity's dark and light themes via `@modelcontextprotocol/ext-apps/react`.
- **Customizable 7-Stage Default Pipeline**: `Backlog → Plan → Develop → Test → UAT → Deploy → Complete` — rename, recolor, reorder, add/remove columns, and configure WIP limits.
- **Hybrid Stage-Linked Actions** (explicitly triggered per card):
  - **Agent Prompt (`agent_prompt`)**: Renders Handlebars-style template variables (`{{card.id}}`, `{{card.title}}`, `{{board.workspacePath}}`, etc.) and dispatches them to the current conversation (`current`), a new background conversation (`new`), or model context (`context`). Gracefully falls back to clipboard copy in the conversation-less `global` view.
  - **Shell Command (`shell_command`)**: Executes commands server-side inside the board's linked `workspacePath` with configurable timeouts, 64 KiB output capture, exit-code badges, and persistent execution logs.
- **Persistent Multi-Board Storage**: Atomic JSON persistence in `${PLUGIN_DATA}/boards.json` with Zod schema validation.
- **Bidirectional Agent Collaboration**: Antigravity agents can inspect, create, update, and move cards via MCP tools and the bundled `kanban-workflow` skill.

---

## Default Pipeline Stages

| Order | Stage        | Default WIP Limit | Default Action                   | Target    |
| :---- | :----------- | :---------------: | :------------------------------- | :-------- |
| 1     | **Backlog**  |     Unlimited     | `Refine Idea` (Agent Prompt)     | `current` |
| 2     | **Plan**     |         3         | `Draft Plan` (Agent Prompt)      | `current` |
| 3     | **Develop**  |         2         | `Implement` (Agent Prompt)       | `current` |
| 4     | **Test**     |         3         | `Run & Fix Tests` (Agent Prompt) | `current` |
| 5     | **UAT**      |         2         | `UAT Checklist` (Agent Prompt)   | `current` |
| 6     | **Deploy**   |         2         | `Prepare Release` (Agent Prompt) | `current` |
| 7     | **Complete** |     Unlimited     | `Retro & Handoff` (Agent Prompt) | `current` |

---

## Quick Start

### Prerequisites

- **Node.js** (v20+ recommended)
- **pnpm**
- **Antigravity IDE**

### Build & Install into Antigravity

```bash
pnpm install
pnpm run build
pnpm run install:plugin
```

This bundles the plugin into `~/.gemini/config/plugins/kanban-gravity/`. Antigravity discovers new plugins automatically.

Once installed, see the **[User Guide & Operating Manual](docs/USER_GUIDE.md)** for step-by-step instructions on using the board, configuring stage actions, and collaborating with agents.

---

## Architecture & Project Structure

```text
Kaban_gravity/
├── docs/
│   └── USER_GUIDE.md          # Detailed operating manual & template reference
├── plugin/
│   ├── plugin.json            # Antigravity plugin manifest & suggested prompts
│   ├── mcp_config.json        # MCP server launch configuration
│   ├── bin/kanban-server      # Executable server launcher
│   ├── assets/logo.svg        # Plugin icon
│   └── skills/kanban-workflow/SKILL.md  # Agent workflow instructions
├── scripts/
│   └── install-plugin.mjs     # Installs built bundle into ~/.gemini/config/plugins/
├── src/
│   ├── server/                # MCP stdio server, Zod store, shell action runner
│   ├── shared/                # Shared TypeScript types, defaults, template renderer
│   └── ui/                    # React 19 + Vite single-file MCP App UI
└── tests/                     # Vitest unit & integration test suites
```

---

## MCP Tools Reference

### Model-Facing Tools (available to Antigravity agents)

| Tool                 | Description                                                        |
| :------------------- | :----------------------------------------------------------------- |
| `open_kanban`        | Opens or refreshes the Kanban Gravity UI (`aux_pane` or `global`). |
| `kanban_list_boards` | Lists all boards with card and column counts.                      |
| `kanban_get_board`   | Returns full board state (columns, stage actions, cards, history). |
| `kanban_create_card` | Creates a new card (defaults to the first column, e.g. `backlog`). |
| `kanban_move_card`   | Moves a card to another stage or reorders it within a column.      |
| `kanban_update_card` | Updates card metadata, checklist items, notes, or linked files.    |
| `kanban_delete_card` | Deletes a card from a board.                                       |

### App-Only Tools (used internally by the UI)

`kanban_create_board`, `kanban_update_board`, `kanban_delete_board`, `kanban_save_columns`, `kanban_record_action_run`, `kanban_run_shell_action`.

---

## Development & Testing

```bash
pnpm run typecheck   # Strict TypeScript check (server + UI)
pnpm test            # Run Vitest suite
pnpm run build       # Build single-file UI + compiled MCP server
```

### Fast UI Iteration

To iterate on the UI without reinstalling the plugin after every change, point `KANBAN_APP_HTML` to your local build output and re-run:

```bash
export KANBAN_APP_HTML="./dist/ui/index.html"
pnpm run build:ui
```
