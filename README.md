# Kanban Gravity

**Kanban Gravity** (`v1.0.0`) is an Antigravity **MCP App** UI plugin and **AI Project Companion** embedded directly inside Antigravity's **side pane (`aux_pane`)** and **full-page sidebar (`global`)**.

Designed for human-in-the-loop software delivery, it unites project overview telemetry, a customizable Kanban execution board, an Ideas & Notes library, structured Project Knowledge (human-approved decisions), contextual conversations with an asynchronous instruction queue, and tracked Agent execution runs (`AgentRun`).

---

## Key Features (V1)

- **Adaptive Dual-Surface UI**
  - **Side Pane (`aux_pane`) & Full Page (`global`)**: Five primary navigation tabs (**Overview**, **Board** with unified `Lanes` / `List` filters, **Ideas & Notes**, **Conversations**, **Activity** with Timeline & Action Runs) plus a global **`+ New Card`** button and quick **Actions** / **Search (`Cmd/Ctrl+K`)** access.
  - **Native Theme Sync**: Automatically matches Antigravity's dark and light themes via `@modelcontextprotocol/ext-apps/react`.
- **Project Overview Dashboard**: Task counts, completion progress, active `AgentRun` items, blocked tasks, and recent notes/activity in one glance.
- **Typed Cards (`Idea`, `Note`, `Task`) & Archive-First Retention**:
  - Dedicated **Ideas & Notes** library with search, tag filters, pinning, archive toggle, and **Idea → Task conversion** (preserving the original idea with bidirectional links).
  - Archive-first workflow (`archivedAt`) and two-step confirmations for destructive actions.
- **Enhanced Kanban Board**:
  - Customizable 7-stage default pipeline (`Backlog → Plan → Develop → Test → UAT → Deploy → Complete`) with drag-and-drop, WIP limits, shared search/priority/blocked/active-run filters across `Lanes` and `List` views, and `AgentRun` status badges.
  - Strict separation between task business status, `AgentRun` execution status, and instruction queue status.
- **Git Context Integration**:
  - Safe, read-only repo inspection and branch/commit/modified-file linking to tasks (`git_get_status`, `git_link_card`) via `GitService`, plus `AgentRun` Git snapshots.
- **Project Knowledge & Human-Approved Decisions**:
  - Agents propose decisions (`proposed`) via MCP; only the user can `Approve`, `Reject`, or `Supersede` them in the UI.
  - `ContextBuilder` (`project_get_context`) bundles approved decisions, pinned notes, linked cards, and recent messages for agents.
- **Conversations & Pending Instruction Queue**:
  - Project-wide and card-scoped message threads.
  - Asynchronous `PendingInstruction` queue (`queued` → `delivered` → `acknowledged` / `failed` with exponential backoff & retry) when an agent is unavailable.
- **Tracked Agent Execution (`AgentRun`)**:
  - Structured lifecycle (`running` → `awaiting_review` → `approved` / `failed` / `blocked`) with explicit human review (`Approve` / `Request changes`) in `CardModal`.
- **Hybrid Stage-Linked Actions (Security-Hardened)**:
  - **Agent Prompt (`agent_prompt`)**: Renders `{{card.*}}` / `{{column.*}}` / `{{board.*}}` templates and dispatches to `current`, `new`, or `context_only` (with clipboard fallback in `global` view).
  - **Shell Command (`shell_command`)**: Executes inside `workspacePath` with filtered `process.env`, process-group timeout termination, and metadata passed strictly via `KANBAN_*` environment variables (no shell string interpolation).
- **SQLite Persistence with FTS5 & Cold-Start Migration**:
  - Backed exclusively by `node:sqlite` (`${PLUGIN_DATA}/kanban.db`) in WAL mode with FTS5 full-text search, board-scoped transactional writes, single-pass batch reads, and automatic cold-start migration from legacy `boards.json` (v1/v2) with rotated `.bak` backups.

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

- **Node.js** (`>= 22.13.0` required for built-in `node:sqlite`)
- **pnpm**
- **Antigravity IDE**

### Build & Install into Antigravity

```bash
pnpm install
pnpm run build
pnpm run install:plugin
```

This bundles the plugin into `~/.gemini/config/plugins/kanban-gravity/`. Antigravity discovers installed plugins automatically.

See the **[V1 User Guide & Operating Manual](docs/USER_GUIDE.md)** for detailed usage instructions, `KANBAN_*` environment variables, and agent collaboration workflows.

---

## Architecture & Project Structure

```text
Kaban_gravity/
├── docs/
│   ├── PRD.md                           # Functional & technical Product Requirements Document
│   ├── USER_GUIDE.md                    # V1 operating manual & reference
│   └── plans/                           # Dated implementation, stabilization & refactoring plans
├── plugin/
│   ├── plugin.json                      # Antigravity plugin manifest & suggested prompts
│   ├── mcp_config.json                  # MCP server launch configuration
│   ├── bin/kanban-server                # Executable server launcher
│   ├── assets/logo.svg                  # Plugin icon
│   └── skills/kanban-workflow/SKILL.md  # Agent workflow instructions
├── scripts/
│   └── install-plugin.mjs               # Installs built bundle into ~/.gemini/config/plugins/
├── src/
│   ├── server/
│   │   ├── index.ts, mcp.ts             # MCP stdio gateway & server bootstrap
│   │   ├── mcp/                         # Modular tool registrations (board, card, conversation, knowledge, agent, git)
│   │   ├── repositories/                # StoreRepository contract & SqliteRepository (WAL + FTS5)
│   │   ├── services/                    # Board, Card, Conversation, Knowledge, Agent, Git & Activity services
│   │   ├── migrations/                  # Cold-start boards.json → SQLite migration helpers
│   │   ├── actionRunner.ts              # Hardened shell action runner (KANBAN_* env vars)
│   │   └── storageUtils.ts, seedDefaults.ts, formatters.ts
│   ├── shared/                          # Shared Zod v2 schemas, defaults, predicates & template renderer
│   └── ui/
│       ├── App.tsx, styles.css, theme.ts
│       ├── hooks/                       # Domain hooks (useMcpHost, useBoardSync, useGitStatus, useCardActions, ...)
│       └── components/                  # Tabs, modals, TaskFilterBar, ErrorBanner, card-modal/*
└── tests/                               # 12 Vitest unit, repository, MCP & UI race test suites
```

---

## MCP Tools Reference

Kanban Gravity exposes **39 MCP tools** with strict visibility guardrails (`["model", "app"]` vs `["app"]`-only):

### Model & App Tools (26 — available to Antigravity agents)

| Category          | Tools                                                                                                                     |
| :---------------- | :------------------------------------------------------------------------------------------------------------------------ |
| **UI & Boards**   | `open_kanban`, `kanban_list_boards`, `kanban_get_board`                                                                   |
| **Legacy Cards**  | `kanban_create_card`, `kanban_move_card`, `kanban_update_card`                                                            |
| **Overview**      | `project_get_overview`, `project_get_context`                                                                             |
| **Typed Cards**   | `card_get`, `card_search`, `card_archive`, `card_link`, `card_convert`                                                    |
| **Conversations** | `conversation_add_message`, `conversation_get`, `instruction_queue`, `instruction_get_pending`, `instruction_acknowledge` |
| **Knowledge**     | `knowledge_search`, `knowledge_propose_decision`                                                                          |
| **Agent Runs**    | `agent_start_run`, `agent_update_run`, `agent_complete_run`, `agent_report_blocker`                                       |
| **Git**           | `git_get_status`, `git_link_card`                                                                                         |

### App-Only Tools (13 — UI-exclusive human guardrails)

`kanban_create_board`, `kanban_update_board`, `kanban_delete_board`, `kanban_save_columns`, `kanban_delete_card`, `kanban_record_action_run`, `kanban_run_shell_action`, `instruction_mark_delivered`, `instruction_fail`, `knowledge_approve_decision`, `knowledge_reject_decision`, `knowledge_supersede_decision`, `agent_approve_run`.

---

## Development & Testing

```bash
pnpm run typecheck   # Strict TypeScript check (server + UI)
pnpm test            # Run Vitest unit & integration suite
pnpm run build       # Build single-file UI + compiled MCP server
```

### Fast UI Iteration

To iterate on the UI without reinstalling the plugin after every change, point `KANBAN_APP_HTML` to your local build output and re-run:

```bash
export KANBAN_APP_HTML="./dist/ui/index.html"
pnpm run build:ui
```
