# Kanban Gravity

**Version:** `1.0.0` · **Last updated:** 2026-12-10 · **Runtime:** Node.js `>= 22.13.0` (`node:sqlite`)  
**Product:** Antigravity MCP App — Side Pane (`aux_pane`) and Full-Page Sidebar (`global`)

**Kanban Gravity** is a persistent, human-in-the-loop **AI Project Companion** embedded directly inside Antigravity. It pairs a React 19 UI with a local SQLite-backed MCP server so Antigravity agents and humans share one durable project record: tasks, ideas, reference notes, approved decisions, conversations, asynchronous instructions, execution runs (`AgentRun`), and read-only Git context.

> For the complete operating manual, all 13 architecture/lifecycle diagrams, and the full 41-tool specification, see **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)**.

---

## System Overview

```mermaid
flowchart TD
    classDef host fill:#1e293b,stroke:#64748b,color:#f8fafc
    classDef ui fill:#0f766e,stroke:#2dd4bf,color:#f0fdfa
    classDef mcpModel fill:#1d4ed8,stroke:#60a5fa,color:#eff6ff
    classDef mcpApp fill:#9a3412,stroke:#fb923c,color:#fff7ed
    classDef storage fill:#4c1d95,stroke:#a78bfa,color:#f5f3ff

    subgraph HOST["Antigravity Host & Agent"]
        direction TB
        Agent["Antigravity Agent / LLM"]:::host
        Bridge["Host Bridge (ext-apps / ui/message / toggle-aux-pane)"]:::host
    end

    subgraph UI["Kanban Gravity UI (React 19 Single-File App)"]
        direction TB
        Views["4 Primary Tabs + 2 Header Views + Modals"]:::ui
        ExtClient["ext-apps Client (callServerTool / sendMessage / Clipboard Fallback)"]:::ui
    end

    subgraph SERVER["MCP Server (Node.js >= 22.13.0)"]
        direction TB
        ModelTools["26 Model & App Tools (read, card, context, run, git)"]:::mcpModel
        AppTools["15 App-Only Tools (approve, delete, columns, shell, delivery)"]:::mcpApp
        Services["Services, Read-Only GitService & Non-Sandboxed ActionRunner"]:::host
    end

    subgraph DATA["Local Persistence"]
        direction TB
        SQLite["kanban.db (node:sqlite, WAL, foreign_keys=ON, schema v5)"]:::storage
        Legacy["boards.json (cold-start V1/V2 migration with .bak backups)"]:::storage
    end

    Agent -->|"MCP tools"| ModelTools
    Bridge <-->|"ext-apps protocol"| ExtClient
    Views --> ExtClient
    ExtClient -->|"callServerTool"| ModelTools
    ExtClient -->|"callServerTool (UI-only)"| AppTools
    ModelTools --> Services
    AppTools --> Services
    Services --> SQLite
    Legacy -->|"Migrated once if DB absent/empty"| SQLite
```

---

## Key Capabilities

- **Adaptive Dual-Surface UI (`aux_pane` & `global`)**
  - **4 Primary Navigation Tabs:** **Overview**, **Board** (`Lanes` and `List` views with shared filters), **Ideas & Notes** (`Inbox` and `Knowledge` sub-tabs), and **Conversations**.
  - **2 Header Icon Views & Global Modals:** **Actions** (`▶`), **Activity** (`🕓`), **`+ New Card`**, **Board Settings**, and **Global Search** (`Cmd/Ctrl+K`), with automatic Antigravity dark/light theme sync.
- **Typed Cards (`idea`, `note`, `task`) & Archive-First Retention**
  - Capture exploratory `idea` cards and durable `note` cards (with `pinned`/`favorite` context flags) separately from executable `task` cards.
  - Convert ready ideas into linked tasks (`card_convert`) while preserving the original idea and bidirectional links; archive cards (`card_archive`) instead of deleting.
- **Customizable Pipelines & Role-Aware Progression**
  - **Advanced** (7-stage default) and **Simple** (4-stage) presets with soft WIP limits (`1..99`) and explicit `Column.role` (`backlog`, `active`, `review`, `done`).
  - Strict separation across **task stage/status**, **`AgentRun` status**, and **`PendingInstruction` status**.
- **Tracked Agent Execution (`AgentRun`) & Human Review**
  - Validated lifecycle (`queued` → `running` → `awaiting_review` → `approved` / `failed` / `blocked`) with SQLite single-active-run-per-task enforcement (`queued | running | blocked`), bidirectional `Card.blocked` sync, and UI-exclusive human approval (`agent_approve_run`).
- **Asynchronous Instructions & Delivery Safety**
  - Durable `PendingInstruction` queue (`queued` → `sending` → `delivered` → `acknowledged`, plus `failed` with 30s–15m exponential backoff and `delivery_unknown` for ambiguous host dispatches or 5-minute startup lease recovery).
  - Never auto-resends `delivery_unknown` instructions; requires explicit human verification or resend confirmation.
- **Project Knowledge & Context Assembly**
  - Agents propose decisions (`proposed`) via `knowledge_propose_decision`; only humans can `Approve`, `Reject`, or `Supersede` them in the UI.
  - `project_get_context` assembles token-budgeted bundles of approved decisions, pinned/favorite notes, linked cards, recent messages, pending instructions, and active runs.
- **Read-Only Git Context & Stage-Linked Actions**
  - `git_get_status` and `git_link_card` inspect `workspacePath` read-only (`--no-optional-locks`) and verify commit SHAs against Git.
  - Stage actions support templated `agent_prompt` (`current`, `new`, `context_only`, plus clipboard fallback) and local `shell_command` execution (App-only, filtered `SAFE_ENV_KEYS`, `KANBAN_*` env vars, `1s..300s` timeout, 64 KiB output cap; **not a security sandbox**).
- **SQLite Storage, Migrations & Crash Recovery**
  - Backed by `node:sqlite` (`kanban.db`) in WAL mode with `foreign_keys = ON`, `busy_timeout = 5000`, `PRAGMA quick_check`, schema v5, and startup recovery for stale `sending` instructions and orphaned runs.
  - Note: an `fts_entries` FTS5 virtual table is maintained on writes and tested in Vitest, while runtime `card_search`, `knowledge_search`, and `GlobalSearchModal` currently execute in-memory weighted/substring search (`searchBoardKnowledge`).

---

## Human-in-the-Loop Safety Model

Kanban Gravity enforces key governance boundaries directly in tool visibility (`["model", "app"]` vs. `["app"]`-only) and service validation:

- Agents **cannot** approve their own `AgentRun` (`agent_approve_run` is `["app"]`-only).
- Agents **cannot** approve, reject, or supersede Project Knowledge decisions (`knowledge_*_decision` write actions are `["app"]`-only).
- Agents **cannot** run local shell commands (`kanban_run_shell_action` is `["app"]`-only) or permanently delete boards/cards.
- Agents **must not** move a task to the final `Complete` stage without explicit human confirmation.

---

## Default Pipeline Stages

### Advanced Preset (7 Stages — Default)

| Order | Stage        | Role      | Default WIP Limit | Default Stage Action (`agent_prompt`) |
| :---: | :----------- | :-------- | :---------------: | :------------------------------------ |
|   1   | **Backlog**  | `backlog` |     Unlimited     | `Refine Idea` (`current`)             |
|   2   | **Plan**     | `active`  |        `3`        | `Draft Plan` (`current`)              |
|   3   | **Develop**  | `active`  |        `2`        | `Implement` (`current`)               |
|   4   | **Test**     | `review`  |        `3`        | `Run & Fix Tests` (`current`)         |
|   5   | **UAT**      | `review`  |        `2`        | `UAT Checklist` (`current`)           |
|   6   | **Deploy**   | `review`  |        `2`        | `Prepare Release` (`current`)         |
|   7   | **Complete** | `done`    |     Unlimited     | `Retro & Handoff` (`current`)         |

The **Simple** preset creates 4 stages: `Backlog` (`backlog`), `In Progress` (`active`, WIP `3`), `Review` (`review`, WIP `3`), and `Done` (`done`).

---

## Quick Start

### Prerequisites

- **Node.js `>= 22.13.0`** (enforced at startup by `plugin/bin/kanban-server` for built-in `node:sqlite`)
- **pnpm**
- **Antigravity IDE**

### Build & Install into Antigravity

```bash
pnpm install
pnpm run build
pnpm run install:plugin
```

This installs the compiled server, single-file UI, manifest, launcher, and `kanban-workflow` skill into `~/.gemini/config/plugins/kanban-gravity/`.

---

## Architecture & Project Structure

```text
Kaban_gravity/
├── docs/
│   ├── PRD.md                           # Functional & technical Product Requirements Document
│   ├── USER_GUIDE.md                    # V2 operating manual (13 Mermaid diagrams, 41-tool manual)
│   ├── USER_GUIDE_V2_CHANGELOG.md       # V2 changelog & source-code audit report
│   └── plans/                           # Implementation, stabilization & refactoring plans
├── plugin/
│   ├── plugin.json                      # Antigravity plugin manifest & suggested prompts
│   ├── mcp_config.json                  # MCP server launch config (--data-dir=${PLUGIN_DATA})
│   ├── bin/kanban-server                # Executable launcher (enforces Node.js >= 22.13.0)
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
│   │   ├── actionRunner.ts              # Hardened local shell runner (KANBAN_* env vars)
│   │   └── storageUtils.ts, seedDefaults.ts, formatters.ts
│   ├── shared/                          # Shared Zod schemas, defaults, state machines & template renderer
│   └── ui/
│       ├── App.tsx, styles.css, theme.ts
│       ├── hooks/                       # Domain hooks (useMcpHost, useBoardSync, useGitStatus, useCardActions, ...)
│       └── components/                  # Tabs, modals, TaskFilterBar, ErrorBanner, card-modal/*
└── tests/                               # 20 Vitest unit, repository, MCP & UI race test files
```

---

## MCP Tools Summary (41 Registered Tools)

Kanban Gravity registers **41 MCP tools** (`26` `["model", "app"]` and `15` `["app"]`-only):

### Model & App Tools (26 — Callable by Agents & UI)

| Group                                | Tools                                                                                                                                  |
| :----------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| **Board & Overview (4)**             | `open_kanban`, `kanban_list_boards`, `kanban_get_board`, `project_get_overview`                                                        |
| **Cards (8)**                        | `kanban_create_card`, `kanban_move_card`, `kanban_update_card`, `card_get`, `card_search`, `card_archive`, `card_link`, `card_convert` |
| **Conversations & Instructions (5)** | `conversation_add_message`, `conversation_get`, `instruction_queue`, `instruction_get_pending`, `instruction_acknowledge`              |
| **Knowledge & Context (3)**          | `project_get_context`, `knowledge_search`, `knowledge_propose_decision`                                                                |
| **Agent Runs (4)**                   | `agent_start_run`, `agent_update_run`, `agent_complete_run`, `agent_report_blocker`                                                    |
| **Git (2)**                          | `git_get_status`, `git_link_card`                                                                                                      |

### App-Only Tools (15 — UI-Exclusive Guardrails)

| Group                            | Tools                                                                                                             |
| :------------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| **Board Admin (4)**              | `kanban_create_board`, `kanban_update_board`, `kanban_delete_board`, `kanban_save_columns`                        |
| **Destructive / Local Exec (3)** | `kanban_delete_card`, `kanban_record_action_run`, `kanban_run_shell_action`                                       |
| **Instruction Delivery (4)**     | `instruction_mark_sending`, `instruction_mark_delivered`, `instruction_mark_delivery_unknown`, `instruction_fail` |
| **Decision Governance (3)**      | `knowledge_approve_decision`, `knowledge_reject_decision`, `knowledge_supersede_decision`                         |
| **Run Approval (1)**             | `agent_approve_run`                                                                                               |

See **[Section 14 of USER_GUIDE.md](docs/USER_GUIDE.md#14-mcp-tools-reference-41-registered-tools)** for full schemas, validation rules, side effects, and examples.

---

## Development & Verification

```bash
pnpm run typecheck   # Strict TypeScript check (server + UI, zero any)
pnpm test            # Run Vitest suite (20 test files)
pnpm run build       # Build single-file UI (dist/ui/index.html) + compiled MCP server
```

### Fast UI Iteration

When iterating on the UI without reinstalling the plugin, point `KANBAN_APP_HTML` to the absolute path of your local build output:

```bash
export KANBAN_APP_HTML="$(pwd)/dist/ui/index.html"
pnpm run build:ui
```
