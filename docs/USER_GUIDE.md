# Kanban Gravity — User Guide & Operating Manual (V2)

**Version documented:** V2.0.0 (Operating Manual for Kanban Gravity v1.0.0)  
**Last updated:** 2026-12-10  
**Reference implementation:** repository commit `8b3da4596d0e89f968271a516f3efd89cf7ec2b3`  
**Product:** Antigravity MCP App — Side Pane (`aux_pane`) and Full-page Sidebar (`global`)  
**Runtime:** Node.js `>= 22.13.0` (`node:sqlite`), React 19 + Vite single-file UI, `@modelcontextprotocol/ext-apps`

> **Accuracy & Safety Note:** This manual is verified directly against the repository source code, Zod schemas, SQLite repository, services, UI hooks, and test suite at the reference commit. When a behavior is safety-critical, this guide explicitly separates what the software **enforces**, what is **advisory**, and what **requires human action**.

---

## Visual Table of Contents

```text
KANBAN GRAVITY V2 OPERATING MANUAL
├── Orientation & Safety
│   ├── 1. System Overview .......................... Architecture (Diagram 1), capabilities & limits
│   ├── 2. Human Control & Operational Safety ....... HITL rules, 3 state dimensions, security boundaries
│   └── 3. Quick-Start Workflow & Installation ...... Node >= 22.13.0, build, install, first launch
├── User-Facing Workspace
│   ├── 4. Navigating the Interface ................. 4 primary tabs, 2 header views, global modals
│   ├── 5. Project Information Model ................ Entities & SQLite relationships (Diagram 2)
│   ├── 6. Boards & Project Workflow ................ Presets, WIP, roles, autoAdvance (Diagram 3)
│   └── 7. Cards: Ideas, Notes & Tasks .............. Types, conversion, archive vs delete (Diagram 4)
├── Agent Collaboration & Execution
│   ├── 8. Conversations & Instruction Delivery ..... State machine (Diagram 5) & host bridge (Diagram 12)
│   ├── 9. Agent Execution & Human Review ........... AgentRun lifecycle & concurrency (Diagram 6)
│   ├── 10. Project Knowledge & Decisions ........... Proposal, approval & context builder (Diagram 7)
│   ├── 11. Git Integration ......................... Observed vs reported metadata (Diagram 8)
│   └── 12. Stage-Linked Actions & Execution ........ Prompts, shell runner & security (Diagram 9)
├── Technical Internals & Reference
│   ├── 13. Storage, Migration, Backup & Recovery ... SQLite/WAL/FTS5 (Diagram 10) & recovery (Diagram 11)
│   ├── 14. MCP Tools Reference (41 Tools) .......... Visibility (Diagram 13) & 6-group tool manual
│   ├── 15. End-to-End Operating Procedures ......... Practical step-by-step playbooks
│   ├── 16. Troubleshooting ......................... Diagnostics & safe recovery
│   └── 17. Best Practices & Developer Commands ..... Team habits & verification scripts
└── Appendices
    ├── Appendix A: Glossary ........................ Key terms and exact meanings
    ├── Appendix B: Status & Enum Reference ......... All verified schema enums
    └── Appendix C: Documentation Maintenance ....... Synchronization checklist
```

### Quick Navigation

1. [System Overview — What Kanban Gravity Is (and Is Not)](#1-system-overview--what-kanban-gravity-is-and-is-not)
2. [Human Control and Operational Safety](#2-human-control-and-operational-safety)
3. [Quick-Start Workflow and Installation](#3-quick-start-workflow-and-installation)
4. [Navigating the Interface](#4-navigating-the-interface)
5. [Project Information Model](#5-project-information-model)
6. [Boards and Project Workflow](#6-boards-and-project-workflow)
7. [Cards: Ideas, Notes, and Tasks](#7-cards-ideas-notes-and-tasks)
8. [Conversations and Instruction Delivery](#8-conversations-and-instruction-delivery)
9. [Agent Execution and Human Review](#9-agent-execution-and-human-review)
10. [Project Knowledge and Decisions](#10-project-knowledge-and-decisions)
11. [Git Integration](#11-git-integration)
12. [Stage-Linked Actions and Execution](#12-stage-linked-actions-and-execution)
13. [Technical Internals: Storage, Migration, Backup, and Recovery](#13-technical-internals-storage-migration-backup-and-recovery)
14. [MCP Tools Reference (41 Registered Tools)](#14-mcp-tools-reference-41-registered-tools)
15. [End-to-End Operating Procedures](#15-end-to-end-operating-procedures)
16. [Troubleshooting](#16-troubleshooting)
17. [Operational Best Practices and Developer Commands](#17-operational-best-practices-and-developer-commands)

- [Appendix A — Glossary](#appendix-a--glossary)
- [Appendix B — Status and Enum Reference](#appendix-b--status-and-enum-reference)
- [Appendix C — Documentation Maintenance](#appendix-c--documentation-maintenance)

---

## 1. System Overview — What Kanban Gravity Is (and Is Not)

**Kanban Gravity** is a persistent project companion embedded inside Antigravity. It pairs a human-facing React UI (`aux_pane` side pane and `global` full-page view) with a local Node.js MCP server backed by SQLite, enabling Antigravity agents to read and update structured project state without replacing human judgment.

### 1.1 System Architecture

The diagram below shows the implemented runtime components, communication directions, and the boundary between **Model & App** MCP tools, **App-only** MCP tools, and **UI/Host** operations.

```mermaid
flowchart TD
    classDef host fill:#1e293b,stroke:#64748b,color:#f8fafc
    classDef ui fill:#0f766e,stroke:#2dd4bf,color:#f0fdfa
    classDef mcpModel fill:#1d4ed8,stroke:#60a5fa,color:#eff6ff
    classDef mcpApp fill:#9a3412,stroke:#fb923c,color:#fff7ed
    classDef service fill:#374151,stroke:#9ca3af,color:#f9fafb
    classDef storage fill:#4c1d95,stroke:#a78bfa,color:#f5f3ff

    subgraph HOST["Antigravity Host & Agent Runtime"]
        direction TB
        Agent["Antigravity Agent / LLM"]:::host
        HostBridge["Host Bridge (ext-apps / ui/message / toggle-aux-pane)"]:::host
    end

    subgraph UI["Kanban Gravity UI (React 19 Single-File App)"]
        direction TB
        AppShell["App Shell (4 Tabs + 2 Header Views + Modals)"]:::ui
        ExtClient["ext-apps Client (callServerTool / sendMessage / updateModelContext)"]:::ui
        Clipboard["Clipboard Fallback (when host messaging unavailable)"]:::ui
    end

    subgraph SERVER["Node.js MCP Server (src/server)"]
        direction TB
        ModelTools["26 Model & App Tools (read, card, context, run, git)"]:::mcpModel
        AppTools["15 App-only Tools (approve, delete, columns, shell, delivery)"]:::mcpApp
        Services["Domain Services (Board, Card, Conversation, Knowledge, Agent, Git)"]:::service
        ActionRunner["Shell Action Runner (exec /bin/sh or cmd.exe, no sandbox)"]:::service
        GitExec["Git Service (read-only execFile git)"]:::service
    end

    subgraph DATA["Persistence & Local Environment"]
        direction TB
        SqliteRepo["SqliteRepository (node:sqlite, WAL, FKs, schema v5)"]:::storage
        JsonMig["JSON Migration Layer (boards.json V1/V2 -> .bak / .migrated)"]:::storage
        LocalRepo["Local Git Repository & Workspace (workspacePath)"]:::storage
    end

    Agent -->|"MCP tool calls"| ModelTools
    HostBridge <-->|"ext-apps protocol"| ExtClient
    AppShell --> ExtClient
    ExtClient -->|"Fallback"| Clipboard
    ExtClient -->|"callServerTool (all 41 tools)"| ModelTools
    ExtClient -->|"callServerTool (UI-exclusive)"| AppTools
    ModelTools --> Services
    AppTools --> Services
    AppTools --> ActionRunner
    Services --> GitExec
    Services --> SqliteRepo
    JsonMig -->|"Cold start if DB absent/empty"| SqliteRepo
    ActionRunner -->|"cwd: workspacePath"| LocalRepo
    GitExec -->|"--no-optional-locks"| LocalRepo
```

### 1.2 What Kanban Gravity Can Do

- **Organize work across lifecycles:** Maintain multiple boards with customizable workflow columns, WIP limits, ideas, durable notes, and executable tasks.
- **Assemble focused agent context:** Build token-budgeted context bundles (`project_get_context`) combining approved decisions, pinned/favorite notes, linked cards, recent messages, pending instructions, and active AgentRuns.
- **Coordinate durable instructions:** Persist user instructions in SQLite (`queued`), dispatch them through the host bridge when available, track delivery uncertainty (`delivery_unknown`), and allow agents to retrieve and acknowledge them across sessions.
- **Track execution attempts:** Record `AgentRun` lifecycles (`queued`, `running`, `awaiting_review`, `approved`, `failed`, `blocked`), touched files, progress summaries, and verified Git links.
- **Run repeatable stage actions:** Dispatch templated `agent_prompt` actions to Antigravity or execute configured `shell_command` actions in `workspacePath`.

### 1.3 What Kanban Gravity Cannot Do

- **Cannot inspect private Antigravity chats:** MCP tools only read messages explicitly persisted in Kanban Gravity (`messages` table). Ordinary Antigravity conversations are not automatically mirrored into the board.
- **Cannot wake an inactive agent:** If no agent session is running, queueing an instruction stores it durably in SQLite, but does not spawn or wake an agent. The agent must retrieve pending instructions when active.
- **Cannot guarantee execution from delivery:** `delivered` only means the Antigravity host bridge accepted the dispatch. It does **not** prove the agent read, understood, or executed the instruction.
- **Cannot sandbox shell commands:** `shell_command` actions execute directly on the host OS with the MCP server's user permissions (see [Section 12.2](#122-shell-command-shell_command)).
- **Cannot replace human approval:** Agents cannot approve their own `AgentRun`, approve their own `Decision` proposals, or move tasks to `Complete` without explicit human confirmation.

---

## 2. Human Control and Operational Safety

Kanban Gravity is built around **human-in-the-loop (HITL)** governance. Technical guardrails enforce key boundaries in the MCP server and SQLite schema, while workflow rules govern agent behavior.

### 2.1 Enforced vs. Policy Boundaries

| Boundary                            | Enforcement Mechanism                                                                                                                                                                                 | Why It Matters                                                                                      |
| :---------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **AgentRun approval**               | Enforced in code: `agent_approve_run` is `["app"]`-only; `validateAgentRunTransition` rejects `to === "approved"` when `actor !== "user"` (`FORBIDDEN_TRANSITION`).                                   | An agent can mark work `awaiting_review`, never `approved`.                                         |
| **Decision approval & superseding** | Enforced in code: `knowledge_propose_decision` always creates `status: "proposed"`. `knowledge_approve_decision`, `knowledge_reject_decision`, and `knowledge_supersede_decision` are `["app"]`-only. | Proposed decisions never enter `project_get_context.approvedDecisions` until a human approves them. |
| **Shell command execution**         | Enforced in code: `kanban_run_shell_action` is `["app"]`-only. Card fields are passed via `KANBAN_*` env vars, never interpolated into command strings.                                               | Models cannot trigger arbitrary local shell commands through MCP.                                   |
| **Destructive deletion**            | Enforced in code: `kanban_delete_board` and `kanban_delete_card` are `["app"]`-only with UI confirmation.                                                                                             | Models can only archive cards (`card_archive`), preserving history.                                 |
| **Uncertain instruction delivery**  | Enforced in code: `delivery_unknown` instructions are excluded from `instruction_get_pending` and `project_get_context`, and cannot be resent without `allowResendUnknown: true`.                     | Prevents silent duplicate execution after ambiguous host responses or crashes.                      |
| **Final `Complete` stage**          | Workflow policy (`kanban-workflow` skill & `autoAdvance` guards): `agent_start_run` and `agent_complete_run` never auto-advance into a `done` column.                                                 | Moving a task to `Complete` via `kanban_move_card` requires explicit human confirmation.            |

### 2.2 Three Independent State Dimensions

Do not conflate these three independent state machines:

1. **Task stage & status (`Column` + `Card.taskStatus`):** Where the work sits in the Kanban pipeline (`Backlog` → `Complete`) and its business state (`todo`, `preparing`, `in_progress`, `review`, `done`).
2. **AgentRun status (`AgentRun.status`):** The outcome of a specific agent execution attempt (`queued`, `running`, `awaiting_review`, `approved`, `failed`, `blocked`).
3. **Instruction status (`PendingInstruction.status`):** The transmission state of a user instruction (`queued`, `sending`, `delivered`, `delivery_unknown`, `acknowledged`, `failed`).

A task can be in `Test` with `taskStatus: "review"` while its latest `AgentRun` is `awaiting_review`. Approving the `AgentRun` advances the task one column forward (e.g., to `UAT`), not necessarily all the way to `Complete`.

---

## 3. Quick-Start Workflow and Installation

### 3.1 System Requirements

- **Antigravity IDE**
- **Node.js `>= 22.13.0`** (enforced by `package.json` `engines.node` and `plugin/bin/kanban-server` before launching, because the server uses Node's built-in `node:sqlite` `DatabaseSync` without experimental flags)
- **pnpm** (for building and installing from source)
- **Git** (optional, required for `git_get_status` and `git_link_card`)

### 3.2 Build and Install from Source

From the repository root:

```bash
pnpm install
pnpm run build
pnpm run install:plugin
```

`pnpm run install:plugin` bundles the compiled MCP server (`dist/server/`), single-file UI (`dist/ui/index.html`), plugin manifest (`plugin/plugin.json`), MCP config (`plugin/mcp_config.json`), launcher (`plugin/bin/kanban-server`), and `kanban-workflow` skill into:

```text
~/.gemini/config/plugins/kanban-gravity/
```

The `mcp_config.json` launcher invokes `bash "${PLUGIN_ROOT}/bin/kanban-server" "--data-dir=${PLUGIN_DATA}"`. If Node.js is missing or older than `22.13.0`, `kanban-server` exits with code `1` and prints a diagnostic error to `stderr` before touching SQLite.

### 3.3 Opening Kanban Gravity

- **Side Pane (`aux_pane`):** Ask the Antigravity agent to open Kanban Gravity, or invoke `open_kanban`.
- **Full-Page Sidebar (`global`):** Click the Kanban Gravity icon in the Antigravity sidebar.

Both surfaces read and write the exact same SQLite database.

### 3.4 First-Run Checklist

1. Open Kanban Gravity and confirm the intended board is active.
2. Open **Board Settings** (`⚙`) to verify the board name and `keyPrefix` (up to 8 uppercase characters, used for IDs like `KBG-12`).
3. Set `workspacePath` to the local project/repository root if you plan to use Git integration or `shell_command` actions.
4. Review the workflow columns, `Column.role` assignments, and WIP limits.
5. Capture initial project conventions or constraints as **pinned Notes** or **approved Decisions**.
6. Start an agent session and instruct it to call `project_get_context` and `instruction_get_pending`.

---

## 4. Navigating the Interface

The React UI (`src/ui/App.tsx`) provides **4 primary navigation tabs**, **2 header icon-button views**, and **4 global/contextual modals**:

### 4.1 Primary Navigation Tabs (`<nav className="kg-tabs">`)

1. **Overview (`OverviewTab`):** Project health dashboard showing card counts (tasks, ideas, notes, archived), stage pipeline breakdown, active `AgentRun`s, blocked tasks with reasons, pending instructions, proposed decisions awaiting review, recent activity, and recent notes.
2. **Board (`BoardTab` / `PipelineTab`):** The task execution workspace. Supports **Lanes view** (columns with drag-and-drop) and **List view** (compact pipeline table), search/filtering by priority, tags, blocked status, and active AgentRuns, soft WIP-limit indicators, and AgentRun status badges.
3. **Ideas & Notes (`IdeasNotesTab`):** Contains two sub-views:
   - **Inbox (`inbox`):** Manage `idea` and `note` cards, filter by type/tags/status, pin/favorite notes for agent context, archive items, and convert ideas into tasks (`card_convert`).
   - **Knowledge (`knowledge`):** Review `proposed` decisions, approve/reject proposals, and browse `approved` or `superseded` decisions.
4. **Conversations (`ConversationsTab`):** Project-wide (`general`) and card-scoped discussion threads, plus the **Pending Instructions** panel with delivery status badges and recovery controls (`Retry`, `Force retry`, `Confirm resend`, `Mark acknowledged`).

### 4.2 Header Icon Views & Global Controls

- **Actions (`ActionsTab`, `▶` button):** Configure stage-linked `agent_prompt` or `shell_command` actions and column pipeline settings.
- **Activity (`ActivityTimelineTab`, `🕓` button):** Chronological timeline of domain `ActivityEvent`s (up to 500 stored) and `ActionRun` execution logs (up to 200 stored).
- **`+ New Card` (`NewCardModal`):** Create an `idea`, `note`, or `task` from anywhere in the app.
- **Board Settings (`BoardSettingsModal`):** Switch boards, create/update/delete boards, and configure `workspacePath`.
- **Global Search (`GlobalSearchModal`, `Cmd/Ctrl+K`):** Instant cross-entity search across cards, decisions, and messages.

---

## 5. Project Information Model

Every board is an isolated project namespace in SQLite (`board_id` is part of every child table's primary key and cascades on board deletion). Notice the distinction between **enforced SQL foreign keys** and **logical references** (for example, `cards.column_id` and `agent_runs.task_id` are logical references without SQLite `FOREIGN KEY` constraints).

```mermaid
erDiagram
    BOARD ||--o{ COLUMN : "contains (SQL FK)"
    BOARD ||--o{ CARD : "contains (SQL FK)"
    BOARD ||--o{ MESSAGE : "contains (SQL FK)"
    BOARD ||--o{ PENDING_INSTRUCTION : "contains (SQL FK)"
    BOARD ||--o{ DECISION : "contains (SQL FK)"
    BOARD ||--o{ AGENT_RUN : "contains (SQL FK)"
    BOARD ||--o{ ACTION_HISTORY : "contains (SQL FK)"
    BOARD ||--o{ ACTIVITY_EVENT : "contains (SQL FK)"

    CARD ||--o{ CARD_LINK : "links to/from (SQL FK)"
    COLUMN ||--o{ CARD : "groups (logical column_id)"
    CARD ||--o{ AGENT_RUN : "executed by (logical task_id)"
    CARD ||--o{ MESSAGE : "scoped thread (optional card_id)"
    CARD ||--o{ PENDING_INSTRUCTION : "targets (optional task_id)"
    CARD ||--o{ ACTION_HISTORY : "runs action (logical card_id)"
    CARD ||--o{ ACTIVITY_EVENT : "logged in (optional card_id)"
    DECISION ||--o| DECISION : "superseded_by_id (optional)"

    BOARD {
        string id PK
        string name
        string keyPrefix
        string workspacePath "nullable"
    }
    COLUMN {
        string id PK
        string role "backlog|active|review|done"
        int wipLimit "nullable 1..99"
        json action "nullable"
    }
    CARD {
        string id PK
        string type "idea|note|task"
        string columnId
        string gitBranch "nullable"
        string archivedAt "nullable"
    }
    AGENT_RUN {
        string id PK
        string taskId
        string status "queued|running|awaiting_review|approved|failed|blocked"
        string gitCommitSha "nullable"
    }
    PENDING_INSTRUCTION {
        string id PK
        string taskId "nullable"
        string status "queued|sending|delivered|delivery_unknown|acknowledged|failed"
    }
    DECISION {
        string id PK
        string status "proposed|approved|rejected|superseded"
        string category "nullable"
    }
```

### 5.1 Key Identifier & Selection Rules

- **Card IDs:** Generated sequentially per board using `keyPrefix` + `nextCardNumber` (e.g., `KBG-1`, `KBG-2`). Always pass the exact `cardId` (not the display title) to MCP tools.
- **Board selection (`boardId`):** Most MCP tools accept an optional `boardId`. If omitted, the server uses `store_meta.active_board_id`. Always pass `boardId` explicitly in multi-board automation.

---

## 6. Boards and Project Workflow

### 6.1 Default Workflow Presets

When creating a board (`kanban_create_board`), you can choose between two presets (`"advanced"` is the default):

- **Advanced Preset (7 stages):** `Backlog` → `Plan` → `Develop` → `Test` → `UAT` → `Deploy` → `Complete`
- **Simple Preset (4 stages):** `Backlog` → `In Progress` (`wipLimit: 3`) → `Review` (`wipLimit: 3`) → `Done`

| Stage (Advanced) | Default `role` | Default WIP Limit  | Default Stage Action (`agent_prompt`) |
| :--------------- | :------------- | :----------------- | :------------------------------------ |
| **Backlog**      | `backlog`      | Unlimited (`null`) | Refine Idea                           |
| **Plan**         | `active`       | `3`                | Draft Plan                            |
| **Develop**      | `active`       | `2`                | Implement                             |
| **Test**         | `review`       | `3`                | Run & Fix Tests                       |
| **UAT**          | `review`       | `2`                | UAT Checklist                         |
| **Deploy**       | `review`       | `2`                | Prepare Release                       |
| **Complete**     | `done`         | Unlimited (`null`) | Retro & Handoff                       |

### 6.2 Workflow Transitions, Roles, and WIP Limits

```mermaid
flowchart TD
    classDef backlog fill:#334155,stroke:#94a3b8,color:#f8fafc
    classDef active fill:#0f766e,stroke:#2dd4bf,color:#f0fdfa
    classDef review fill:#b45309,stroke:#fbbf24,color:#fffbeb
    classDef done fill:#15803d,stroke:#4ade80,color:#f0fdf4
    classDef decision fill:#1e293b,stroke:#60a5fa,color:#eff6ff

    Backlog["Backlog (role: backlog, WIP: none)"]:::backlog
    Plan["Plan (role: active, WIP: 3)"]:::active
    Develop["Develop (role: active, WIP: 2)"]:::active
    Test["Test (role: review, WIP: 3)"]:::review
    UAT["UAT (role: review, WIP: 2)"]:::review
    Deploy["Deploy (role: review, WIP: 2)"]:::review
    Complete["Complete (role: done, WIP: none)"]:::done
    HumanGate{"Human Confirmation / Approval"}:::decision

    Backlog -->|"Manual / kanban_move_card"| Plan
    Backlog -->|"Auto: agent_start_run (if autoAdvance != false)"| Develop
    Plan -->|"Auto: agent_start_run (if autoAdvance != false)"| Develop
    Develop -->|"Auto: agent_complete_run (awaiting_review)"| Test
    Test -->|"Human: agent_approve_run (+1 stage)"| UAT
    UAT -->|"Human: agent_approve_run (+1 stage)"| Deploy
    Deploy --> HumanGate
    HumanGate -->|"Explicit human action / approval"| Complete
```

### 6.3 Pipeline Customization & `Column.role` Resolution

Columns can be renamed, reordered, recolored, assigned WIP limits, or deleted (provided no cards—including archived cards—still reference the removed `columnId`, which throws `COLUMN_NOT_EMPTY`) via `kanban_save_columns` in the Actions editor.

- **WIP limits (`1..99` or `null`):** Soft workflow signals, never hard blocks. Moving an active task into a column that exceeds `wipLimit` succeeds and returns a `wipWarning`.
- **Explicit `Column.role`:** Always set `role` (`backlog`, `active`, `review`, `done`) when customizing column titles. `resolveTargetColumn` prioritizes explicit `col.role` over legacy ID/title alias matching, and `agent_start_run` / `agent_complete_run` never auto-advance into a `done` column.
- **Human-only `Complete`:** Only a human (via UI drag-and-drop, `agent_approve_run` from the immediately preceding stage, or explicitly authorized `kanban_move_card`) should move a task into `Complete`.

---

## 7. Cards: Ideas, Notes, and Tasks

Kanban Gravity separates exploratory thinking, durable reference knowledge, and executable work using three card types (`idea`, `note`, `task`).

### 7.1 Card Types, Conversion, and Execution Eligibility

```mermaid
flowchart TD
    classDef idea fill:#6d28d9,stroke:#c4b5fd,color:#f5f3ff
    classDef note fill:#0369a1,stroke:#7dd3fc,color:#f0f9ff
    classDef task fill:#0f766e,stroke:#5eead4,color:#f0fdfa
    classDef gate fill:#1e293b,stroke:#94a3b8,color:#f8fafc
    classDef archive fill:#475569,stroke:#cbd5e1,color:#f8fafc
    classDef danger fill:#991b1b,stroke:#fca5a5,color:#fef2f2

    Start(["New Card (+ New Card / kanban_create_card)"]) --> TypeCheck{"Card Type?"}
    TypeCheck -->|"idea"| IdeaNode["Idea (inbox → exploring → planned)"]:::idea
    TypeCheck -->|"note"| NoteNode["Note (active, optional pinned/favorite)"]:::note
    TypeCheck -->|"task (default)"| TaskNode["Task (todo → preparing → in_progress → review → done)"]:::task

    IdeaNode -->|"Ready for execution (card_convert)"| ConvertNode["Idea → converted + creates linked Tasks"]:::task
    ConvertNode --> TaskNode

    IdeaNode -->|"Not executable directly"| NotExec["Ineligible for AgentRun / git_link_card (INVALID_CARD_TYPE)"]:::danger
    NoteNode -->|"Pinned/Favorite enters project_get_context"| ContextPool["Included in Agent Context"]:::note
    NoteNode -->|"Not executable directly"| NotExec

    TaskNode --> ExecCheck{"archivedAt == null?"}:::gate
    ExecCheck -->|"Yes (active task)"| Eligible["Eligible for kanban_move_card, AgentRun, git_link_card"]:::task
    ExecCheck -->|"No (archived)"| ArchivedState["Archived (preserved, searchable with includeArchived)"]:::archive

    IdeaNode -->|"card_archive"| ArchivedState
    NoteNode -->|"card_archive"| ArchivedState
    TaskNode -->|"card_archive"| ArchivedState
    ArchivedState -->|"kanban_update_card (restore: true)"| RestoreNode["Restored (archivedAt: null)"]:::gate
    ArchivedState -.->|"UI-only kanban_delete_card"| DeletedNode["Permanently Deleted (App-only)"]:::danger
```

### 7.2 Execution Eligibility Rules

`findActiveTaskOrThrow` enforces two strict invariants before any task execution, stage move, or Git linking:

1. `card.type === "task"` (otherwise `INVALID_CARD_TYPE`). Ideas and notes cannot have `AgentRun`s or Git links.
2. `card.archivedAt === null` (otherwise `INVALID_STATE`). Archived tasks must be restored (`kanban_update_card({ cardId, restore: true })`) before execution.

Additionally, automatic stage progression (`autoAdvance`) requires `!card.blocked`.

### 7.3 Common Fields and Array-Replacement Semantics

- **Shared fields:** `title` (1–200 chars), `description` (max 10,000), `priority` (`low`, `medium`, `high`, `critical`), `tags` (max 20), `category`, `linkedFiles` (max 30 project-relative paths), `checklist` (max 50 `{ id, text, done }` items), `notes` (max 10,000), `linkedCardIds`, `archivedAt`.
- **Important update rule:** `kanban_update_card` leaves omitted fields unchanged, **but supplying an array (`tags`, `linkedFiles`, `checklist`) replaces the entire stored array**. Always call `card_get` first, merge your changes, and then call `kanban_update_card`.

### 7.4 Archive vs. Delete

- **Prefer `card_archive`:** Hides cards from active views while preserving history, activity logs, and links. Set `ideaStatus: "archived"` (ideas) or `noteStatus: "archived"` (notes); task `taskStatus` is preserved.
- **Permanent deletion (`kanban_delete_card`):** Strictly **App-only** (UI confirmation required). Cleans dangling `linkedCardIds` across the board. Never available to agents.

---

## 8. Conversations and Instruction Delivery

### 8.1 Conversation Threads vs. Pending Instructions

- **Conversations (`messages`):** Durable project-wide (`conversationId: "general"`) or card-scoped (`cardId`) discussion records (`user`, `agent`, `system`). Capped at 1,000 messages per board.
- **Pending Instructions (`pendingInstructions`):** Actionable work requests queued for an agent (`queued` → `acknowledged`), capped at 500 per board.

### 8.2 Instruction Delivery State Machine

```mermaid
flowchart TD
    classDef queued fill:#334155,stroke:#94a3b8,color:#f8fafc
    classDef sending fill:#1d4ed8,stroke:#60a5fa,color:#eff6ff
    classDef delivered fill:#0f766e,stroke:#2dd4bf,color:#f0fdfa
    classDef ack fill:#15803d,stroke:#4ade80,color:#f0fdf4
    classDef failed fill:#b91c1c,stroke:#fca5a5,color:#fef2f2
    classDef unknown fill:#b45309,stroke:#fbbf24,color:#fffbeb

    Queued(["queued (instruction_queue)"]):::queued
    Sending["sending (instruction_mark_sending, App-only)"]:::sending
    Delivered["delivered (host bridge accepted, App-only)"]:::delivered
    Failed["failed (exponential backoff: 30s..15m, App-only)"]:::failed
    Unknown["delivery_unknown (uncertain outcome or 5m lease expired)"]:::unknown
    Ack(["acknowledged (instruction_acknowledge)"]):::ack

    Queued -->|"UI dispatch"| Sending
    Queued -->|"Agent polls & accepts"| Ack
    Sending -->|"Host accepted"| Delivered
    Sending -->|"Known error"| Failed
    Sending -->|"Ambiguous error / 5m startup lease expired"| Unknown
    Delivered -->|"Agent confirms receipt"| Ack
    Failed -->|"UI Retry / Force retry"| Sending
    Failed -->|"Agent polls & accepts"| Ack
    Unknown -->|"UI Confirm resend (allowResendUnknown: true)"| Sending
    Unknown -->|"Human verified & Mark acknowledged"| Ack
```

**Critical distinction between stages:**

| Milestone                         | What Happened                                                 | What It Does **NOT** Prove                        |
| :-------------------------------- | :------------------------------------------------------------ | :------------------------------------------------ |
| **Created (`queued`)**            | Saved in SQLite `pending_instructions`.                       | Does not notify or wake an agent.                 |
| **Sent (`sending`)**              | UI began host dispatch (`lastAttemptAt` recorded).            | Has not yet been accepted by the host.            |
| **Accepted (`delivered`)**        | Antigravity host bridge accepted the dispatch.                | Does **not** prove the agent read or executed it. |
| **Acknowledged (`acknowledged`)** | Agent called `instruction_acknowledge`.                       | Does **not** prove the task itself is finished.   |
| **Executed**                      | Agent performed the work and updated/completed an `AgentRun`. | Tracked via `AgentRun`, not instruction status.   |

### 8.3 Handling `delivery_unknown` and Startup Recovery

If a send fails ambiguously, `markDelivered` fails after `app.sendMessage`, or the server restarts while an instruction has been in `sending` for more than **5 minutes** (`SENDING_RECOVERY_LEASE_MS = 300,000` ms, or `last_attempt_at IS NULL`), Kanban Gravity sets the instruction to `delivery_unknown` and **never auto-resends it**. Moreover, `delivery_unknown` and `sending` instructions are excluded from `instruction_get_pending` and `project_get_context`.

**Human recovery procedure:**

1. Inspect the Antigravity conversation to see whether the agent actually received the instruction.
2. If the agent already received or handled it, click **Mark acknowledged** in the UI (`instruction_acknowledge`).
3. Only if you confirm the agent did not receive it, click **Confirm resend** (`allowResendUnknown: true`).

### 8.4 Antigravity and Agent Communication Flow

```mermaid
sequenceDiagram
    actor User
    participant UI as Kanban Gravity UI
    participant Server as MCP Server & SQLite
    participant Host as Antigravity Host Bridge
    participant Agent as Antigravity Agent

    User->>UI: Queue instruction (or via instruction_queue)
    UI->>Server: instruction_queue (status: queued)
    Server-->>UI: PendingInstruction (queued)

    alt Host messaging available (Side Pane)
        UI->>Server: instruction_mark_sending (App-only)
        UI->>Host: updateModelContext + sendMessage
        alt Host accepts dispatch
            Host-->>UI: Accepted
            UI->>Server: instruction_mark_delivered (status: delivered)
        else Ambiguous / network / timeout error
            Host-->>UI: Uncertain / Error
            UI->>Server: instruction_mark_delivery_unknown (no auto-resend)
        end
    else Host unavailable or Global view
        Note over UI,Server: Instruction stays queued in SQLite
    end

    Note over Agent: Later, when agent session is active
    Agent->>Server: project_get_context + instruction_get_pending
    Server-->>Agent: queued / failed / delivered (excludes sending & delivery_unknown)
    Agent->>Server: instruction_acknowledge (status: acknowledged)
    Agent->>Server: agent_start_run / agent_update_run / agent_complete_run
    UI->>Server: Focus refresh / kanban_get_board
    Server-->>UI: Updated state displayed
```

**Communication limitations:**

- MCP cannot automatically read every internal Antigravity chat.
- MCP cannot wake an inactive agent; an active agent session must invoke `instruction_get_pending` or receive the dispatched host message.
- `delivered` only reflects host acceptance, never guaranteed execution.

---

## 9. Agent Execution and Human Review

### 9.1 AgentRun Lifecycle

An `AgentRun` tracks one agent execution attempt on a single active `task` card.

```mermaid
flowchart TD
    classDef queued fill:#334155,stroke:#94a3b8,color:#f8fafc
    classDef running fill:#1d4ed8,stroke:#60a5fa,color:#eff6ff
    classDef blocked fill:#b45309,stroke:#fbbf24,color:#fffbeb
    classDef review fill:#7c3aed,stroke:#c4b5fd,color:#f5f3ff
    classDef approved fill:#15803d,stroke:#4ade80,color:#f0fdf4
    classDef failed fill:#b91c1c,stroke:#fca5a5,color:#fef2f2

    Queued(["queued (agent_start_run status: queued)"]):::queued
    Running["running (agent_start_run / agent_update_run)"]:::running
    Blocked["blocked (agent_report_blocker / update_run / startup orphan)"]:::blocked
    Review["awaiting_review (agent_complete_run, autoAdvance → Test)"]:::review
    Approved(["approved (Human UI-only: agent_approve_run, +1 stage)"]):::approved
    Failed(["failed (agent_complete_run / UI cancel)"]):::failed

    Queued -->|"Agent starts"| Running
    Queued -->|"Blocker reported"| Blocked
    Queued -->|"Cancelled with error"| Failed
    Running -->|"Work finished"| Review
    Running -->|"Blocker hit"| Blocked
    Running -->|"Execution failed"| Failed
    Blocked -->|"Unblocked (card blocked: false → requeues)"| Queued
    Blocked -->|"Agent resumes"| Running
    Blocked -->|"Abandoned"| Failed
    Review -->|"Human approves (App-only)"| Approved
    Review -->|"Human / Agent fails"| Failed
```

### 9.2 Concurrency, Deduplication, and Human-Only Transitions

- **Single active run per task:** SQLite enforces a partial unique index (`idx_agent_runs_one_active_per_task`) on `(board_id, task_id)` for `queued`, `running`, and `blocked` runs.
  - Calling `agent_start_run` without `runId` while a `running` run exists returns `{ alreadyActive: true }` without overwriting metadata or advancing stages.
  - If a `queued` run exists, `agent_start_run` promotes it to `running`.
  - If a `blocked` run exists, `agent_start_run` fails with `INVALID_STATE` until the blocker is resolved.
  - Note: `awaiting_review` is not in the concurrency-exclusive index, so a new run can technically start while a prior run awaits review—teams should review or close `awaiting_review` runs first to avoid overlapping edits.
- **Human-only approval:** Only `actor === "user"` via the App-only `agent_approve_run` tool can transition `awaiting_review` → `approved`. Approving a run automatically advances the task by **one column** (`column.order + 1`, allowing entry into `done`).
- **Block/unblock sync:** Updating a task card with `blocked: false` automatically re-queues any `blocked` runs on that task (`status: "queued"`).

---

## 10. Project Knowledge and Decisions

Project Knowledge stores durable architectural, product, and engineering decisions (`goals`, `requirements`, `constraints`, `architecture`, `conventions`).

```mermaid
flowchart TD
    classDef agent fill:#1d4ed8,stroke:#60a5fa,color:#eff6ff
    classDef proposed fill:#b45309,stroke:#fbbf24,color:#fffbeb
    classDef approved fill:#15803d,stroke:#4ade80,color:#f0fdf4
    classDef rejected fill:#991b1b,stroke:#fca5a5,color:#fef2f2
    classDef superseded fill:#475569,stroke:#cbd5e1,color:#f8fafc

    Obs["Agent discovers constraint or choice"]:::agent
    Propose["knowledge_propose_decision (always status: proposed)"]:::proposed
    HumanGate{"Human Review in Knowledge Panel"}
    Approve["knowledge_approve_decision (App-only → approved)"]:::approved
    Reject["knowledge_reject_decision (App-only → rejected)"]:::rejected
    Supersede["knowledge_supersede_decision (App-only, acyclic → superseded)"]:::superseded
    Context["project_get_context (includes approvedDecisions + pinned/favorite Notes)"]:::approved

    Obs --> Propose
    Propose --> HumanGate
    HumanGate -->|"Accept"| Approve
    HumanGate -->|"Decline"| Reject
    Approve --> Context
    Approve -->|"Replaced by newer approved decision"| Supersede
```

- **Context assembly (`project_get_context`):** Only `approved` decisions are injected into `approvedDecisions`. When `tokenBudget` is provided, the builder always includes `project`, `activeTask`, and matching `pendingInstructions`, then greedily packs `linkedCards` (+20 score boost), `pinnedNotes` (top 10), `approvedDecisions` (top 15), `activeAgentRuns`, `recentMessages` (up to 12), and `recentActivity` (top 15), setting `truncated: true` if any item is omitted.

---

## 11. Git Integration

Git integration operates **read-only** against `board.workspacePath` using `execFile("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...])` with a 5-second timeout and 512 KiB buffer.

```mermaid
flowchart TD
    classDef git fill:#0f766e,stroke:#2dd4bf,color:#f0fdfa
    classDef agent fill:#1d4ed8,stroke:#60a5fa,color:#eff6ff
    classDef card fill:#4c1d95,stroke:#a78bfa,color:#f5f3ff
    classDef check fill:#1e293b,stroke:#94a3b8,color:#f8fafc

    Repo["Local Git Repository (workspacePath)"]:::git
    Status["git_get_status (branch, headSha, ahead/behind, modifiedFiles <= 100, recentCommits <= 30)"]:::git
    Verify{"git_link_card Validation"}:::check
    AgentMeta["Agent-reported metadata (explicit branch, files, AgentRun gitBranch/gitCommitSha)"]:::agent
    CardState["Task Card (gitBranch, gitCommits <= 50, linkedFiles <= 30)"]:::card
    RunState["Linked AgentRun (gitBranch, gitCommitSha, touchedFiles <= 100)"]:::card

    Repo -->|"Observed read-only snapshot"| Status
    Repo -->|"rev-parse + log -1 verifies commitShas"| Verify
    Verify -->|"expectedWorkspacePath & expectedBranch match"| CardState
    Verify -->|"If runId provided"| RunState
    AgentMeta -->|"Format/length checked only (not Git-verified)"| CardState
    AgentMeta -->|"Format/length checked only"| RunState
```

**Observed vs. agent-reported data:**

- **Observed from Git:** `git_get_status` snapshots, `commitShas` verified via `git rev-parse --verify --end-of-options <sha>^{commit}` in `git_link_card`, `linkCurrentBranch`, `linkModifiedFiles`, and `AgentService.resolveGitHead` fallback.
- **Agent-reported (unverified against Git/FS):** Explicit `branch` or `files` strings passed to `git_link_card`, and `gitBranch` / `gitCommitSha` / `touchedFiles` passed to `agent_start_run` / `agent_update_run` / `agent_complete_run`.

---

## 12. Stage-Linked Actions and Execution

Each workflow column can define one stage action (`agent_prompt` or `shell_command`), triggered manually from a card.

```mermaid
flowchart TD
    classDef ui fill:#0f766e,stroke:#2dd4bf,color:#f0fdfa
    classDef prompt fill:#1d4ed8,stroke:#60a5fa,color:#eff6ff
    classDef shell fill:#9a3412,stroke:#fb923c,color:#fff7ed
    classDef danger fill:#991b1b,stroke:#fca5a5,color:#fef2f2
    classDef audit fill:#374151,stroke:#9ca3af,color:#f9fafb

    Trigger["User clicks Stage Action on Card"]:::ui
    Kind{"Action Kind?"}
    PromptPath["agent_prompt: Render {{card.*}}, {{column.*}}, {{board.*}}, {{runId}}"]:::prompt
    TaskRun["If Task: pre-create queued AgentRun (autoAdvance: false)"]:::prompt
    Dispatch["Dispatch via target: current / new / context_only (or Clipboard fallback)"]:::prompt

    ShellPath["shell_command (App-only: kanban_run_shell_action)"]:::shell
    EnvBuild["Filter env to SAFE_ENV_KEYS + inject KANBAN_* vars"]:::shell
    ExecHost["Spawn /bin/sh -c or cmd.exe /c in workspacePath (NO SANDBOX)"]:::danger
    TimeoutCap["Timeout 1s..300s (default 60s, SIGTERM + 2s SIGKILL), 64 KiB cap"]:::shell
    Record["Record ActionRun (max 200) + auto-block Task on failure"]:::audit

    Trigger --> Kind
    Kind -->|"agent_prompt"| PromptPath
    PromptPath --> TaskRun
    TaskRun --> Dispatch
    Dispatch --> Record
    Kind -->|"shell_command"| ShellPath
    ShellPath --> EnvBuild
    EnvBuild --> ExecHost
    ExecHost --> TimeoutCap
    TimeoutCap --> Record
```

### 12.1 Agent Prompt (`agent_prompt`)

- **Targets:** `current` (active chat via `app.sendMessage`), `new` (new background chat via `ui/message`), `context_only` (attaches context pill via `app.updateModelContext`). Falls back to clipboard copy if the host surface lacks the required capability.
- **Supported template variables (`renderActionTemplate`):** `{{card.id}}`, `{{card.title}}`, `{{card.description}}`, `{{card.priority}}`, `{{card.tags}}`, `{{card.notes}}`, `{{card.linkedFiles}}`, `{{card.checklist}}`, `{{column.id}}`, `{{column.title}}`, `{{board.id}}`, `{{board.name}}`, `{{board.description}}`, `{{board.workspacePath}}`, and `{{runId}}`. Unknown placeholders are left verbatim.

### 12.2 Shell Command (`shell_command`)

- **Execution & Security Reality:** `kanban_run_shell_action` is **App-only** (`["app"]`). Card metadata is never interpolated into the command string; it is passed via `KANBAN_BOARD_ID`, `KANBAN_BOARD_NAME`, `KANBAN_WORKSPACE_PATH`, `KANBAN_CARD_ID`, `KANBAN_CARD_TITLE`, `KANBAN_CARD_DESCRIPTION`, `KANBAN_CARD_NOTES`, `KANBAN_CARD_PRIORITY`, `KANBAN_CARD_TAGS`, `KANBAN_CARD_FILES`, `KANBAN_STAGE_ID`, and `KANBAN_STAGE_TITLE`. The environment is filtered to `SAFE_ENV_KEYS` (`PATH`, `HOME`, `USER`, `SHELL`, `LANG`, `LC_ALL`, `TMPDIR`, etc.).
- **Not a sandbox:** Commands run directly via `/bin/sh -c` (POSIX) or `cmd.exe /c` (Windows) with the full OS permissions of the Antigravity/MCP server user.
- **Auto-blocking:** When a `shell_command` fails or times out, `recordActionRun` automatically marks the task card `blocked` (`"<actionLabel> failed: <summary>"`). A subsequent successful run with the same `actionLabel` clears that blocker.

---

## 13. Technical Internals: Storage, Migration, Backup, and Recovery

### 13.1 Storage Architecture

```mermaid
flowchart TD
    classDef cfg fill:#334155,stroke:#94a3b8,color:#f8fafc
    classDef db fill:#4c1d95,stroke:#a78bfa,color:#f5f3ff
    classDef search fill:#0f766e,stroke:#2dd4bf,color:#f0fdfa
    classDef legacy fill:#9a3412,stroke:#fb923c,color:#fff7ed

    DataDir["Data Dir Resolution: --data-dir > KANBAN_DATA_DIR > ./.local-data"]:::cfg
    Sqlite["kanban.db (node:sqlite DatabaseSync, WAL, foreign_keys=ON, busy_timeout=5000, schema v5)"]:::db
    Sidecars["WAL Sidecars (kanban.db-wal & kanban.db-shm)"]:::db
    FtsTable["fts_entries (FTS5 virtual table, updated programmatically, no SQL triggers)"]:::search
    RuntimeSearch["Runtime Search (card_search & knowledge_search use in-memory searchBoardKnowledge)"]:::search
    JsonLegacy["Legacy boards.json (V1/V2 cold-start migration only)"]:::legacy

    DataDir --> Sqlite
    Sqlite <--> Sidecars
    Sqlite --> FtsTable
    Sqlite -->|"Reads full board store"| RuntimeSearch
    JsonLegacy -->|"Migrated once if DB absent or uninitialized"| Sqlite
```

**Implemented vs. unused/partial details:**

- **PRAGMAs set at open:** `PRAGMA busy_timeout = 5000`, `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, and `PRAGMA quick_check` (when `kanban.db` already existed). `PRAGMA synchronous` is **not** explicitly overridden (uses SQLite's WAL default).
- **FTS5 reality:** The `fts_entries` virtual table is maintained programmatically in `writeBoardToDb` (covering active cards, messages, and decisions), and `SqliteRepository.searchFts()` is tested in Vitest. However, in the current production runtime, `card_search`, `knowledge_search`, and the UI `GlobalSearchModal` use in-memory substring/weighted search (`searchBoardKnowledge`) rather than `searchFts`.

### 13.2 Backup, Migration, and Recovery

```mermaid
flowchart TD
    classDef start fill:#1e293b,stroke:#94a3b8,color:#f8fafc
    classDef mig fill:#9a3412,stroke:#fb923c,color:#fff7ed
    classDef ok fill:#15803d,stroke:#4ade80,color:#f0fdf4
    classDef rec fill:#b45309,stroke:#fbbf24,color:#fffbeb
    classDef err fill:#991b1b,stroke:#fca5a5,color:#fef2f2

    Boot(["Server Startup (initializeDatabase)"]):::start
    DbExists{"kanban.db exists?"}:::start
    CheckJson{"boards.json exists?"}:::mig
    Seed["Seed default board (createSeedStore)"]:::ok
    MigV1["If V1 JSON: write boards.v1.bak.json + convert to V2"]:::mig
    MigV2["Write boards.v2.bak.json + import to SQLite + rename to boards.migrated.<ts>.json"]:::mig
    QuickCheck{"PRAGMA quick_check == ok?"}:::start
    Corrupt["Fail fast: CORRUPT_STORE (preserve files, manual restore)"]:::err
    Recovery["recoverInterruptedOperations: sending > 5m → delivery_unknown; orphaned runs → blocked"]:::rec
    Ready(["Server Ready"]):::ok

    Boot --> DbExists
    DbExists -->|"No"| CheckJson
    CheckJson -->|"No"| Seed
    CheckJson -->|"Yes"| MigV1
    MigV1 --> MigV2
    MigV2 --> Recovery
    Seed --> Recovery
    DbExists -->|"Yes"| QuickCheck
    QuickCheck -->|"No"| Corrupt
    QuickCheck -->|"Yes"| Recovery
    Recovery --> Ready
```

**Safe Cold Backup & Restore Procedure (WAL Mode):**

1. Stop Antigravity / the Kanban Gravity MCP server and confirm the Node process has exited.
2. Copy `kanban.db`, `kanban.db-wal`, and `kanban.db-shm` **together** as a consistent set from `~/.gemini/config/plugins/kanban-gravity/data/` (or your custom `--data-dir`).
3. To restore, stop the server, back up the current data directory first, restore the consistent set of DB + sidecar files, and restart.

---

## 14. MCP Tools Reference (41 Registered Tools)

### 14.1 Visibility and Permissions (Diagram 13)

Kanban Gravity registers **41 MCP tools** via `registerAppTool` (`src/server/mcp.ts`): **26** with `["model", "app"]` visibility and **15** with `["app"]`-only visibility.

> **Note on README vs. Source Discrepancy:** `README.md` currently lists 39 tools (`26` Model & App, `13` App-only), omitting `instruction_mark_sending` and `instruction_mark_delivery_unknown` which are registered as `["app"]`-only in `src/server/mcp/conversationTools.ts`. This manual documents all **41** registered tools.

```mermaid
flowchart TD
    classDef model fill:#1d4ed8,stroke:#60a5fa,color:#eff6ff
    classDef app fill:#9a3412,stroke:#fb923c,color:#fff7ed
    classDef ui fill:#0f766e,stroke:#2dd4bf,color:#f0fdfa

    subgraph MODEL_APP["26 Model & App Tools (Callable by Agent & UI)"]
        direction TB
        MA_Board["Board & Overview (4): open_kanban, kanban_list_boards, kanban_get_board, project_get_overview"]:::model
        MA_Card["Cards (8): kanban_create_card, kanban_move_card, kanban_update_card, card_get, card_search, card_archive, card_link, card_convert"]:::model
        MA_Conv["Conversations & Instructions (5): conversation_add_message, conversation_get, instruction_queue, instruction_get_pending, instruction_acknowledge"]:::model
        MA_Know["Knowledge (3): project_get_context, knowledge_search, knowledge_propose_decision"]:::model
        MA_Agent["AgentRuns (4): agent_start_run, agent_update_run, agent_complete_run, agent_report_blocker"]:::model
        MA_Git["Git (2): git_get_status, git_link_card"]:::model
    end

    subgraph APP_ONLY["15 App-Only Tools (UI Exclusive via callServerTool)"]
        direction TB
        AO_Board["Board Admin (4): kanban_create_board, kanban_update_board, kanban_delete_board, kanban_save_columns"]:::app
        AO_Card["Destructive / Local Exec (3): kanban_delete_card, kanban_record_action_run, kanban_run_shell_action"]:::app
        AO_Inst["Delivery State (4): instruction_mark_sending, instruction_mark_delivered, instruction_mark_delivery_unknown, instruction_fail"]:::app
        AO_Know["Decision Governance (3): knowledge_approve_decision, knowledge_reject_decision, knowledge_supersede_decision"]:::app
        AO_Agent["Run Approval (1): agent_approve_run"]:::app
    end

    subgraph UI_HOST["Pure UI / Host Operations (No MCP Tool)"]
        direction TB
        UI_Ops["Host Dispatch & Navigation: sendMessage, ui/message, updateModelContext, toggle-aux-pane, Clipboard fallback"]:::ui
    end
```

### 14.2 Common Conventions & Error Handling

- **`boardId`:** Optional on most tools; omitting it targets `store_meta.active_board_id`.
- **Error wrapper (`withErrorHandling`):** All 41 tools catch thrown errors and return `{ isError: true, content: [{ type: "text", text: "Error [<code>]: <message>" }] }` (or `"Error: <message>"` for untyped errors).
- **Array replacement:** On `kanban_update_card`, passing `tags`, `linkedFiles`, or `checklist` overwrites the stored array.

---

### 14.3 Group 1 — Board and Project Management (8 Tools)

Manage boards, configure workflow columns/actions, open the UI, and read project-level metrics.

| Tool Name              | Visibility         | Purpose                                          |
| :--------------------- | :----------------- | :----------------------------------------------- |
| `open_kanban`          | `["model", "app"]` | Open or focus the interactive Kanban UI          |
| `kanban_list_boards`   | `["model", "app"]` | List all boards and active board ID              |
| `kanban_get_board`     | `["model", "app"]` | Read full board view payload                     |
| `project_get_overview` | `["model", "app"]` | Read high-level metrics and active work          |
| `kanban_create_board`  | `["app"]`          | Create a new board (`simple` or `advanced`)      |
| `kanban_update_board`  | `["app"]`          | Update board metadata and `workspacePath`        |
| `kanban_delete_board`  | `["app"]`          | Permanently delete a board (requires `>1` board) |
| `kanban_save_columns`  | `["app"]`          | Replace/reorder columns and stage actions        |

#### `open_kanban`

- **Visibility:** `["model", "app"]` (UI resource `ui://kanban-gravity/app.html`, entrypoints `aux_pane` and `global`).
- **Required arguments:** None.
- **Optional arguments:** `boardId` (`string`).
- **Expected result:** `KanbanViewPayload` (`structuredContent`) + board summary text.
- **Side effects:** None (read-only; focusing `boardId` does not mutate persisted `activeBoardId`).
- **Validation rules:** `boardId` must exist if provided.
- **Typical use case:** Open the side pane or refresh the UI after creating/updating tasks.
- **Restrictions / failures:** Throws `BOARD_NOT_FOUND` if `boardId` is invalid.

#### `kanban_list_boards`

- **Visibility:** `["model", "app"]`
- **Required / Optional arguments:** None (`{}`).
- **Expected result:** `{ activeBoardId: string, boards: BoardSummary[] }`.
- **Side effects:** None (read-only).
- **Validation rules:** None.
- **Typical use case:** Discover available `boardId` values before targeting a specific project.
- **Restrictions / failures:** Surfaces storage errors (`CORRUPT_STORE`, SQLite I/O errors).

#### `kanban_get_board`

- **Visibility:** `["model", "app"]`
- **Required arguments:** None.
- **Optional arguments:** `boardId` (`string`).
- **Expected result:** Full `KanbanViewPayload` (columns, cards, actions, history).
- **Side effects:** None (read-only).
- **Validation rules:** `boardId` must exist if provided.
- **Typical use case:** UI initial load or full board inspection; prefer `card_get` or `project_get_context` for narrow agent queries.
- **Restrictions / failures:** Throws `BOARD_NOT_FOUND`.

#### `project_get_overview`

- **Visibility:** `["model", "app"]`
- **Required arguments:** None.
- **Optional arguments:** `boardId` (`string`).
- **Expected result:** `{ project, counts, pipeline, activeRuns, blockedCards, recentActivity }` (`recentActivity` capped at 10; `activeRuns` excludes `blocked`).
- **Side effects:** None (read-only).
- **Validation rules:** `boardId` must exist if provided.
- **Typical use case:** Quick dashboard check of blocked tasks, pending instructions, and proposed decisions.
- **Restrictions / failures:** Throws `BOARD_NOT_FOUND`.

#### `kanban_create_board`

- **Visibility:** `["app"]`-only
- **Required arguments:** `name` (`string`, min 1 non-whitespace char, max 120 trimmed).
- **Optional / Nullable arguments:** `description` (`string`, max 1000), `workspacePath` (`string | null`, max 500), `keyPrefix` (`string`, uppercased & sliced to 8 chars), `preset` (`"simple" | "advanced"`, defaults to `"advanced"`).
- **Expected result:** `KanbanViewPayload` focused on the new board.
- **Side effects:** Creates board (`board-<8hex>`), seeds preset columns, sets `activeBoardId` to the new board.
- **Validation rules:** `BoardSchema.parse` enforces length bounds.
- **Typical use case:** User creates a new project board in Board Settings.
- **Restrictions / failures:** `INVALID_INPUT` (blank name), `ZodError`. Not callable by the model.

#### `kanban_update_board`

- **Visibility:** `["app"]`-only
- **Required arguments:** `boardId` (`string`, min 1).
- **Optional / Nullable arguments:** `name` (`string`, min 1), `description` (`string`), `workspacePath` (`string | null`), `keyPrefix` (`string`).
- **Expected result:** Updated `KanbanViewPayload`.
- **Side effects:** Updates board metadata and `updatedAt`.
- **Validation rules:** Rejects whitespace-only `name` or `keyPrefix`.
- **Typical use case:** User sets `workspacePath` or renames the board.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `INVALID_INPUT`. Not callable by the model.

#### `kanban_delete_board`

- **Visibility:** `["app"]`-only
- **Required arguments:** `boardId` (`string`, min 1).
- **Optional arguments:** None.
- **Expected result:** `KanbanViewPayload` for the remaining active board.
- **Side effects:** Permanently deletes board and cascades all SQLite child rows; switches `activeBoardId` if needed.
- **Validation rules:** At least 2 boards must exist (`boards.length > 1`).
- **Typical use case:** User deletes an obsolete board after UI confirmation.
- **Restrictions / failures:** `LAST_BOARD` if only 1 board exists, `BOARD_NOT_FOUND`. Not callable by the model.

#### `kanban_save_columns`

- **Visibility:** `["app"]`-only
- **Required arguments:** `columns` (non-empty array of `ColumnSchema`: `id`, `title`, `color`, `order`, optional `role`, nullable `wipLimit` `1..99`, nullable `action`).
- **Optional arguments:** `boardId` (`string`).
- **Expected result:** Updated `KanbanViewPayload`.
- **Side effects:** Replaces board columns, infers `role` where omitted, re-indexes `order` (`0..n-1`).
- **Validation rules:** Rejects duplicate column IDs (`DUPLICATE_COLUMN_ID`) and removing any column still referenced by any card, including archived cards (`COLUMN_NOT_EMPTY`).
- **Typical use case:** User customizes pipeline stages, WIP limits, or stage actions in the Actions editor.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `INVALID_INPUT`, `DUPLICATE_COLUMN_ID`, `COLUMN_NOT_EMPTY`. Not callable by the model.

**Example Workflow (Group 1):**

```json
// 1. Agent lists boards to find the target project ID
{ "tool": "kanban_list_boards", "arguments": {} }
// 2. Agent checks high-level health before starting work
{ "tool": "project_get_overview", "arguments": { "boardId": "board-a1b2c3d4" } }
```

**Safety & Permissions:** Board creation, deletion, metadata changes, and pipeline/shell-action configuration are restricted to `["app"]` so an agent cannot alter `workspacePath` or inject shell commands.

---

### 14.4 Group 2 — Card Management (11 Tools)

Create, inspect, search, update, move, link, convert, archive, delete, and run stage actions on cards.

| Tool Name                  | Visibility         | Purpose                                              |
| :------------------------- | :----------------- | :--------------------------------------------------- |
| `kanban_create_card`       | `["model", "app"]` | Create an `idea`, `note`, or `task`                  |
| `kanban_move_card`         | `["model", "app"]` | Move an active `task` to another column/order        |
| `kanban_update_card`       | `["model", "app"]` | Update card fields, status, or restore archived card |
| `card_get`                 | `["model", "app"]` | Fetch a single card with column title                |
| `card_search`              | `["model", "app"]` | Search/filter cards across the board                 |
| `card_archive`             | `["model", "app"]` | Archive a card while preserving history              |
| `card_link`                | `["model", "app"]` | Create a bidirectional link between two cards        |
| `card_convert`             | `["model", "app"]` | Convert an active `idea` into linked `task`(s)       |
| `kanban_delete_card`       | `["app"]`          | Permanently delete a card                            |
| `kanban_record_action_run` | `["app"]`          | Persist an `ActionRun` and update card state         |
| `kanban_run_shell_action`  | `["app"]`          | Execute column `shell_command` in `workspacePath`    |

#### `kanban_create_card`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `title` (`string`, trimmed 1–200 chars).
- **Optional arguments:** `boardId`, `columnId` (validated via `findColumnOrThrow` for any card type; defaults to first sorted column), `type` (`"idea" | "note" | "task"`, default `"task"`), `description` (`<= 10000`), `priority` (`"low" | "medium" | "high" | "critical"`, default `"medium"`), `tags` (`<= 20` items), `linkedFiles` (`<= 30` items), `checklist` (`<= 50` `{ id, text, done }`), `notes` (`<= 10000`).
- **Expected result:** `KanbanViewPayload` containing the new card.
- **Side effects:** Allocates sequential ID (`<keyPrefix>-<n>`), increments `nextCardNumber`, infers `taskStatus`, emits `CardCreated`.
- **Validation rules:** Rejects blank `title`, invalid `columnId`, or exceeded array/string limits.
- **Typical use case:** Capture a new task, idea, or note after verifying no duplicate exists via `card_search`.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `INVALID_INPUT`, `COLUMN_NOT_FOUND`.

#### `kanban_move_card`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `cardId` (`string`), `targetColumnId` (`string`).
- **Optional arguments:** `boardId`, `targetOrder` (`int >= 0`), `actor` (`"user" | "agent"`, default `"user"`).
- **Expected result:** Updated `KanbanViewPayload` (plus `wipWarning` if destination exceeds `wipLimit`).
- **Side effects:** Moves card, normalizes column orders, updates `taskStatus` from destination column, emits `TaskMoved` if column changed.
- **Validation rules:** Target must be a non-archived `task` (`findActiveTaskOrThrow`).
- **Typical use case:** Move a task from `Backlog` to `Plan`.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_CARD_TYPE`, `INVALID_STATE` (archived), `COLUMN_NOT_FOUND`. Agents must not move to `Complete` without explicit human confirmation.

#### `kanban_update_card`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `cardId` (`string`).
- **Optional / Nullable arguments:** `boardId`, `title`, `description`, `priority`, `tags`, `linkedFiles`, `checklist`, `notes`, `ideaStatus`, `explorationNotes`, `noteStatus`, `pinned`, `favorite`, `taskStatus`, `blocked`, `blockerReason` (`string | null`, `<= 1000`), `restore` (`boolean`).
- **Expected result:** Updated `KanbanViewPayload`.
- **Side effects:** Updates provided fields (arrays overwrite existing values); `blocked: false` clears `blockerReason` and re-queues `blocked` AgentRuns on that task; `restore: true` clears `archivedAt` and resets archived idea/note status to `inbox`/`active`; emits `CardUpdated`.
- **Validation rules:** Rejects empty trimmed `title`; enforces field length/array bounds.
- **Typical use case:** Toggle checklist items, pin a note, unblock a task, or restore an archived card.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_INPUT`.

#### `card_get`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `cardId` (`string`).
- **Optional arguments:** `boardId`.
- **Expected result:** `{ boardId: string, card: ProjectCard }` + formatted card details.
- **Side effects:** None (read-only).
- **Validation rules:** Card must exist on board.
- **Typical use case:** Read full card details and current arrays before updating.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`.

#### `card_search`

- **Visibility:** `["model", "app"]`
- **Required arguments:** None.
- **Optional arguments:** `boardId`, `type`, `query`, `tags`, `category`, `includeArchived` (`boolean`), `pinnedOnly` (`boolean`), `blockedOnly` (`boolean`).
- **Expected result:** `{ count: number, cards: ProjectCard[] }`.
- **Side effects:** None (read-only).
- **Validation rules:** None.
- **Typical use case:** Check for existing tasks/ideas before creating duplicates.
- **Restrictions / failures:** `BOARD_NOT_FOUND`.

#### `card_archive`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `cardId` (`string`).
- **Optional arguments:** `boardId`, `actor` (`string`, default `"user"`).
- **Expected result:** `{ card: ProjectCard }`.
- **Side effects:** Sets `archivedAt`, sets `ideaStatus = "archived"` or `noteStatus = "archived"`, emits `CardArchived` (idempotent if already archived).
- **Validation rules:** Card must exist.
- **Typical use case:** Retire obsolete cards without losing history.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`.

#### `card_link`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `sourceCardId` (`string`), `targetCardId` (`string`).
- **Optional arguments:** `boardId`.
- **Expected result:** `{ source: ProjectCard, target: ProjectCard }`.
- **Side effects:** Adds deduplicated bidirectional references in `linkedCardIds`.
- **Validation rules:** `sourceCardId !== targetCardId`; both cards must exist.
- **Typical use case:** Connect a task to a reference note or related task.
- **Restrictions / failures:** `INVALID_INPUT` (self-link), `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`.

#### `card_convert`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `ideaId` (`string`), `tasks` (non-empty array of `{ title, description?, columnId?, priority?, tags?, acceptanceCriteria? }`).
- **Optional arguments:** `boardId`, `actor` (`string`, top-level, default `"user"`).
- **Expected result:** `{ idea: ProjectCard, tasks: ProjectCard[] }`.
- **Side effects:** Sets `idea.ideaStatus = "converted"`, creates linked task(s) inheriting omitted description/priority/tags/linkedFiles, emits `CardConverted`.
- **Validation rules:** Source must be an unarchived `idea`; `tasks` must be non-empty with non-blank titles.
- **Typical use case:** Break an explored idea into executable tasks.
- **Restrictions / failures:** `INVALID_INPUT`, `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_CARD_TYPE`, `INVALID_STATE` (archived), `COLUMN_NOT_FOUND`.

#### `kanban_delete_card`

- **Visibility:** `["app"]`-only
- **Required arguments:** `cardId` (`string`).
- **Optional arguments:** `boardId`.
- **Expected result:** Updated `KanbanViewPayload`.
- **Side effects:** Permanently deletes card, strips dangling `linkedCardIds` references, normalizes column order.
- **Validation rules:** Card must exist.
- **Typical use case:** Exceptional user-confirmed cleanup in the UI.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`. Not callable by the model.

#### `kanban_record_action_run`

- **Visibility:** `["app"]`-only
- **Required arguments:** `cardId`, `columnId`, `columnTitle`, `actionKind` (`"agent_prompt" | "shell_command"`), `actionLabel`, `status` (`"dispatched" | "success" | "failed"`), `summary`.
- **Optional / Nullable arguments:** `boardId`, `output` (default `""`), `exitCode` (`int | null`), `conversationId` (`string | null`).
- **Expected result:** Updated `KanbanViewPayload`.
- **Side effects:** Prepends `ActionRun` (max 200), advances `inbox` idea → `exploring` or `todo` task → `preparing` on `dispatched`; auto-blocks/unblocks tasks on `shell_command` failure/success; emits `CardUpdated`.
- **Validation rules:** `ActionRunSchema.parse` rejects blank required strings.
- **Typical use case:** UI bookkeeping after dispatching a prompt or running a shell action.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`, `COLUMN_NOT_FOUND`, `ZodError`. Not callable by the model.

#### `kanban_run_shell_action`

- **Visibility:** `["app"]`-only
- **Required arguments:** `cardId` (`string`).
- **Optional arguments:** `boardId`.
- **Expected result:** `{ ...view, lastRun: ActionRun }`.
- **Side effects:** Runs column's `shell_command` in `workspacePath` (filtered env + `KANBAN_*` vars, timeout `1s..300s`, 64 KiB output cap) and records `ActionRun` (blocking task on failure).
- **Validation rules:** Column must have `shell_command` action; `board.workspacePath` must be an existing directory.
- **Typical use case:** User runs a stage test/lint command from a card.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`, `COLUMN_NOT_FOUND`, `ActionRunnerError`. Not callable by the model.

**Example Workflow (Group 2):**

```json
// 1. Search before creating
{ "tool": "card_search", "arguments": { "query": "OAuth", "type": "idea" } }
// 2. Convert ready idea KBG-3 into two tasks
{
  "tool": "card_convert",
  "arguments": {
    "ideaId": "KBG-3",
    "actor": "agent",
    "tasks": [
      { "title": "Implement OAuth callback handler", "priority": "high" },
      { "title": "Add OAuth integration tests" }
    ]
  }
}
```

**Safety & Permissions:** Permanent deletion (`kanban_delete_card`) and local shell execution (`kanban_run_shell_action`) are `["app"]`-only.

---

### 14.5 Group 3 — Conversations and Instructions (9 Tools)

Manage project/card discussion threads and the durable instruction delivery queue.

| Tool Name                           | Visibility         | Purpose                                                           |
| :---------------------------------- | :----------------- | :---------------------------------------------------------------- |
| `conversation_add_message`          | `["model", "app"]` | Append a message to a board or card thread                        |
| `conversation_get`                  | `["model", "app"]` | Retrieve messages for a board, card, or thread                    |
| `instruction_queue`                 | `["model", "app"]` | Queue a durable instruction for an agent                          |
| `instruction_get_pending`           | `["model", "app"]` | Fetch `queued`, `failed`, and optionally `delivered` instructions |
| `instruction_acknowledge`           | `["model", "app"]` | Mark an instruction `acknowledged`                                |
| `instruction_mark_sending`          | `["app"]`          | Transition `queued`/`failed`/`delivery_unknown` → `sending`       |
| `instruction_mark_delivered`        | `["app"]`          | Record host bridge acceptance (`delivered`)                       |
| `instruction_mark_delivery_unknown` | `["app"]`          | Record uncertain transmission (`delivery_unknown`)                |
| `instruction_fail`                  | `["app"]`          | Record known transmission failure (`failed`)                      |

#### `conversation_add_message`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `content` (`string`, non-empty trimmed).
- **Optional / Nullable arguments:** `boardId`, `cardId` (`string | null`), `conversationId`, `authorType` (`"user" | "agent" | "system"`, default `"agent"`), `metadata` (`Record<string, string | number | boolean | null>`).
- **Expected result:** `{ message: Message }`.
- **Side effects:** Appends message (board cap 1,000), resolves `conversationId` (`conversationId || cardId || "general"`), emits `MessageAdded`.
- **Validation rules:** Rejects whitespace-only `content`; validates `cardId` if provided.
- **Typical use case:** Leave a progress note or question on a card thread.
- **Restrictions / failures:** `INVALID_INPUT`, `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`.

#### `conversation_get`

- **Visibility:** `["model", "app"]`
- **Required arguments:** None.
- **Optional arguments:** `boardId`, `cardId`, `conversationId`.
- **Expected result:** `{ count: number, messages: Message[] }`.
- **Side effects:** None (read-only).
- **Validation rules:** None.
- **Typical use case:** Read card-scoped discussion before implementing a task.
- **Restrictions / failures:** `BOARD_NOT_FOUND`.

#### `instruction_queue`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `content` (`string`, non-empty trimmed).
- **Optional / Nullable arguments:** `boardId`, `taskId` (`string | null`), `conversationId` (`string | null`), `actor` (`string`, default `"user"`).
- **Expected result:** `{ instruction: PendingInstruction }` (`status: "queued"`).
- **Side effects:** Stores instruction (board cap 500), emits `InstructionQueued`.
- **Validation rules:** Rejects blank `content`; validates `taskId` if provided.
- **Typical use case:** Queue work for an agent when it is offline or in another session.
- **Restrictions / failures:** `INVALID_INPUT`, `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`.

#### `instruction_get_pending`

- **Visibility:** `["model", "app"]`
- **Required arguments:** None.
- **Optional arguments:** `boardId`, `includeDelivered` (`boolean`, default `true`).
- **Expected result:** `{ count: number, instructions: PendingInstruction[] }` (returns `queued`, `failed`, and optionally `delivered`; **excludes** `sending` and `delivery_unknown`).
- **Side effects:** None (read-only).
- **Validation rules:** None.
- **Typical use case:** Called by agents at session start to pick up waiting instructions.
- **Restrictions / failures:** `BOARD_NOT_FOUND`.

#### `instruction_acknowledge`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `instructionId` (`string`).
- **Optional arguments:** `boardId`, `actor` (`string`, default `"agent"`).
- **Expected result:** `{ instruction: PendingInstruction }`.
- **Side effects:** Sets `status = "acknowledged"`, `acknowledgedAt`, backfills `deliveredAt`/`lastAttemptAt`, clears `nextRetryAt`/`error`, emits `InstructionAcknowledged` (idempotent if already `acknowledged`).
- **Validation rules:** Instruction must exist.
- **Typical use case:** Agent confirms receipt after reading an instruction, or user manually clears `delivery_unknown` in UI.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `INSTRUCTION_NOT_FOUND`.

#### `instruction_mark_sending`

- **Visibility:** `["app"]`-only
- **Required arguments:** `instructionId` (`string`).
- **Optional arguments:** `boardId`, `allowResendUnknown` (`boolean`).
- **Expected result:** `{ instruction: PendingInstruction }`.
- **Side effects:** Transitions `queued`, `failed`, or (only with `allowResendUnknown: true`) `delivery_unknown` → `sending`, sets `lastAttemptAt`, clears `nextRetryAt`/`error`, emits `InstructionSending`.
- **Validation rules:** Rejects `acknowledged`, `delivered`, `sending`, and `delivery_unknown` without `allowResendUnknown: true`.
- **Typical use case:** UI acquires sending lock before calling `app.sendMessage`.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `INSTRUCTION_NOT_FOUND`, `INVALID_STATE`. Not callable by the model.

#### `instruction_mark_delivered`

- **Visibility:** `["app"]`-only
- **Required arguments:** `instructionId` (`string`).
- **Optional arguments:** `boardId`.
- **Expected result:** `{ instruction: PendingInstruction }`.
- **Side effects:** Sets `status = "delivered"`, `deliveredAt`, `lastAttemptAt`, clears `nextRetryAt`/`error`, emits `InstructionDelivered`.
- **Validation rules:** Rejects `acknowledged`.
- **Typical use case:** UI records that the host bridge accepted `app.sendMessage`.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `INSTRUCTION_NOT_FOUND`, `INVALID_STATE`. Not callable by the model.

#### `instruction_mark_delivery_unknown`

- **Visibility:** `["app"]`-only
- **Required arguments:** `instructionId` (`string`), `error` (`string`, trimmed 1–2000 chars).
- **Optional arguments:** `boardId`.
- **Expected result:** `{ instruction: PendingInstruction }`.
- **Side effects:** Sets `status = "delivery_unknown"`, increments `retryCount`, sets `lastAttemptAt` & `error`, clears `nextRetryAt`, logs warning, emits `InstructionDeliveryUnknown`.
- **Validation rules:** Rejects `acknowledged` and `delivered`.
- **Typical use case:** UI records ambiguous host dispatch result to prevent blind duplicate resends.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `INSTRUCTION_NOT_FOUND`, `INVALID_STATE`. Not callable by the model.

#### `instruction_fail`

- **Visibility:** `["app"]`-only
- **Required arguments:** `instructionId` (`string`), `error` (`string`, trimmed 1–2000 chars).
- **Optional arguments:** `boardId`.
- **Expected result:** `{ instruction: PendingInstruction }`.
- **Side effects:** Sets `status = "failed"`, increments `retryCount`, computes `nextRetryAt` (30s exponential backoff capped at 15m), logs warning, emits `InstructionFailed`.
- **Validation rules:** Rejects `acknowledged` and `delivered`.
- **Typical use case:** UI records a known transmission failure.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `INSTRUCTION_NOT_FOUND`, `INVALID_STATE`. Not callable by the model.

**Example Workflow (Group 3):**

```json
// 1. Agent checks pending instructions at session start
{ "tool": "instruction_get_pending", "arguments": { "includeDelivered": true } }
// 2. Agent acknowledges instruction after reading it
{ "tool": "instruction_acknowledge", "arguments": { "instructionId": "inst-1234", "actor": "agent" } }
```

**Safety & Permissions:** Delivery transport state transitions (`mark_sending`, `mark_delivered`, `mark_delivery_unknown`, `fail`) are `["app"]`-only so agents cannot forge delivery failures or bypass `delivery_unknown` resend guards.

---

### 14.6 Group 4 — Project Knowledge and Decisions (6 Tools)

Build task-oriented context bundles, search decisions/notes, and govern architectural decision proposals.

| Tool Name                      | Visibility         | Purpose                                             |
| :----------------------------- | :----------------- | :-------------------------------------------------- |
| `project_get_context`          | `["model", "app"]` | Assemble a token-budgeted context bundle            |
| `knowledge_search`             | `["model", "app"]` | Search decisions, active notes, cards, and messages |
| `knowledge_propose_decision`   | `["model", "app"]` | Propose a decision (`status: "proposed"`)           |
| `knowledge_approve_decision`   | `["app"]`          | Approve a proposed decision                         |
| `knowledge_reject_decision`    | `["app"]`          | Reject a proposed decision                          |
| `knowledge_supersede_decision` | `["app"]`          | Mark an approved decision superseded                |

#### `project_get_context`

- **Visibility:** `["model", "app"]`
- **Required arguments:** None.
- **Optional arguments:** `boardId`, `taskId` (`string`), `tokenBudget` (`int > 0`).
- **Expected result:** `{ project, activeTask, linkedCards, approvedDecisions, pinnedNotes, recentMessages, pendingInstructions, activeAgentRuns, recentActivity, tokenEstimate, truncated }`.
- **Side effects:** None (read-only).
- **Validation rules:** If `taskId` is provided, card must exist (`CARD_NOT_FOUND`).
- **Typical use case:** First call at session start or before starting work on a task.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`. Never includes `proposed`, `rejected`, or `superseded` decisions.

#### `knowledge_search`

- **Visibility:** `["model", "app"]`
- **Required arguments:** None.
- **Optional arguments:** `boardId`, `query`, `status` (`"proposed" | "approved" | "rejected" | "superseded"`), `category` (`"goals" | "requirements" | "constraints" | "architecture" | "conventions"`), `tags` (`string[]`), `includeMessages` (`boolean`), `limit` (`int 1..100`, default `20`).
- **Expected result:** `{ decisions, notes, cards, messages }`.
- **Side effects:** None (read-only; uses weighted in-memory `searchBoardKnowledge`).
- **Validation rules:** `limit` bounded `1..100`.
- **Typical use case:** Look up prior architectural decisions or reference notes before proposing a new approach.
- **Restrictions / failures:** `BOARD_NOT_FOUND`. Do not treat `proposed` or `rejected` results as approved rules.

#### `knowledge_propose_decision`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `title` (`string`, trimmed 1–200 chars).
- **Optional arguments:** `boardId`, `description` (`<= 5000`), `rationale` (`<= 5000`), `category` (`KnowledgeCategory`), `proposedBy` (`string`, min 1, default `"agent"`), `tags` (`string[]`).
- **Expected result:** `{ decision: Decision }` (`status: "proposed"`, `approvedBy: null`).
- **Side effects:** Prepends decision to `board.decisions`, emits `DecisionProposed`.
- **Validation rules:** Rejects empty `title`.
- **Typical use case:** Record an architectural or convention choice discovered during implementation for human review.
- **Restrictions / failures:** `INVALID_INPUT`, `BOARD_NOT_FOUND`.

#### `knowledge_approve_decision`

- **Visibility:** `["app"]`-only
- **Required arguments:** `decisionId` (`string`).
- **Optional arguments:** `boardId`, `approvedBy` (`string`, default `"user"`).
- **Expected result:** `{ decision: Decision }`.
- **Side effects:** Transitions `proposed` → `approved`, sets `approvedBy`, emits `DecisionApproved`.
- **Validation rules:** Decision must be in `proposed` status.
- **Typical use case:** Human approves an agent proposal in the Knowledge panel.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `DECISION_NOT_FOUND`, `INVALID_STATE`. Not callable by the model.

#### `knowledge_reject_decision`

- **Visibility:** `["app"]`-only
- **Required arguments:** `decisionId` (`string`).
- **Optional arguments:** `boardId`, `rejectedBy` (`string`, default `"user"`).
- **Expected result:** `{ decision: Decision }`.
- **Side effects:** Transitions `proposed` → `rejected`, clears `approvedBy`, emits `DecisionRejected`.
- **Validation rules:** Decision must be in `proposed` status.
- **Typical use case:** Human declines a proposed decision.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `DECISION_NOT_FOUND`, `INVALID_STATE`. Not callable by the model.

#### `knowledge_supersede_decision`

- **Visibility:** `["app"]`-only
- **Required arguments:** `decisionId` (`string`), `supersededById` (`string`).
- **Optional arguments:** `boardId`.
- **Expected result:** `{ decision: Decision }`.
- **Side effects:** Transitions `approved` → `superseded` and links `supersededById`. (Does not emit an `ActivityEvent`.)
- **Validation rules:** Forbids self-superseding (`decisionId !== supersededById`), requires both decisions to be `approved`, and rejects cycles via `getDecisionGraphChain`.
- **Typical use case:** Replace an older approved decision with a newer approved decision.
- **Restrictions / failures:** `INVALID_INPUT`, `BOARD_NOT_FOUND`, `DECISION_NOT_FOUND`, `INVALID_STATE`. Not callable by the model.

**Example Workflow (Group 4):**

```json
// 1. Load task-focused context within 6,000 tokens
{ "tool": "project_get_context", "arguments": { "taskId": "KBG-12", "tokenBudget": 6000 } }
// 2. Propose a new architectural constraint for human review
{
  "tool": "knowledge_propose_decision",
  "arguments": {
    "title": "Use Zod schemas at all MCP tool boundaries",
    "category": "architecture",
    "rationale": "Guarantees runtime validation and consistent error messages."
  }
}
```

**Safety & Permissions:** Decision approval, rejection, and superseding are strictly `["app"]`-only so project governance remains under human control.

---

### 14.7 Group 5 — Agent Runs (5 Tools)

Track execution attempts, progress, blockers, completion into review, and human approval.

| Tool Name              | Visibility         | Purpose                                        |
| :--------------------- | :----------------- | :--------------------------------------------- |
| `agent_start_run`      | `["model", "app"]` | Start or reuse/promote an `AgentRun` on a task |
| `agent_update_run`     | `["model", "app"]` | Record progress, touched files, or blockers    |
| `agent_complete_run`   | `["model", "app"]` | Finish a run (`awaiting_review` or `failed`)   |
| `agent_report_blocker` | `["model", "app"]` | Block a task and its active run                |
| `agent_approve_run`    | `["app"]`          | Human approval of an `awaiting_review` run     |

#### `agent_start_run`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `taskId` (`string`).
- **Optional / Nullable arguments:** `boardId`, `runId` (`string`), `status` (`"queued" | "running"`, default `"running"`), `agentSessionId` (`string | null`), `conversationId` (`string | null`), `summary` (`string`), `autoAdvance` (`boolean`), `gitBranch` (`string | null`, `<= 200`), `gitCommitSha` (`string | null`, `<= 64`).
- **Expected result:** `{ run: AgentRun, stageTransition: StageTransitionResult, alreadyActive?: true }`.
- **Side effects:** Deduplicates existing `running` run (`alreadyActive: true`), promotes `queued` run, captures Git HEAD if omitted, syncs `card.gitBranch` if null, caps `board.agentRuns` at 500, emits `AgentRunStarted`, and auto-advances `backlog`/`plan` tasks to `develop` unless `autoAdvance === false` or `status === "queued"`.
- **Validation rules:** Target must be an active `task`; rejects if a `blocked` run exists on the task.
- **Typical use case:** Call before editing code on a task.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_CARD_TYPE`, `INVALID_STATE`, `AGENT_RUN_NOT_FOUND`, `FORBIDDEN_TRANSITION`.

#### `agent_update_run`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `runId` (`string`).
- **Optional / Nullable arguments:** `boardId`, `status` (`"queued" | "running" | "blocked"`), `summary`, `touchedFiles` (`string[]`), `error` (`string | null`), `blockerReason` (`string | null`, `<= 2000`), `gitBranch` (`<= 200`), `gitCommitSha` (`<= 64`).
- **Expected result:** `{ run: AgentRun }`.
- **Side effects:** Validates transition (`actor: "agent"`), syncs `blocked` state with the task card, appends `touchedFiles` to `card.linkedFiles`, sets `card.gitBranch` if null.
- **Validation rules:** Cannot transition to `approved` (`FORBIDDEN_TRANSITION`) or `awaiting_review`/`failed` (use `agent_complete_run`).
- **Typical use case:** Record meaningful milestones and touched files during implementation.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `AGENT_RUN_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_CARD_TYPE`, `INVALID_STATE`, `FORBIDDEN_TRANSITION`.

#### `agent_complete_run`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `runId` (`string`), `summary` (`string`, trimmed 1–5000 chars).
- **Optional / Nullable arguments:** `boardId`, `status` (`"awaiting_review" | "failed"`, default `"awaiting_review"`), `result` (`<= 10000`), `error` (`<= 5000`), `touchedFiles` (`string[]`), `autoAdvance` (`boolean`), `gitBranch`, `gitCommitSha`.
- **Expected result:** `{ run: AgentRun, stageTransition: StageTransitionResult }`.
- **Side effects:** Sets `completedAt`, captures Git HEAD snapshot, syncs `touchedFiles`/`gitBranch`, emits `AgentRunCompleted` or `AgentRunFailed`, and auto-advances `develop` → `test` (`review` role) when `awaiting_review` and no concurrent `queued`/`running` run exists.
- **Validation rules:** `queued` cannot transition directly to `awaiting_review`; `queued → failed` requires non-empty `error`/`summary`.
- **Typical use case:** Submit completed work and test results for human review.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `AGENT_RUN_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_CARD_TYPE`, `INVALID_STATE`, `FORBIDDEN_TRANSITION`.

#### `agent_report_blocker`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `taskId` (`string`), `blockerReason` (`string`, trimmed 1–1000 chars).
- **Optional arguments:** `boardId`, `runId` (`string`), `summary` (`<= 2000`).
- **Expected result:** `{ run: AgentRun, card: ProjectCard }`.
- **Side effects:** Marks active run (or creates a `blocked` run) and task card as `blocked`, emits `AgentRunBlocked`.
- **Validation rules:** Rejects empty `blockerReason`; target must be an active `task`.
- **Typical use case:** Halt execution and surface a missing dependency or ambiguous requirement.
- **Restrictions / failures:** `INVALID_INPUT`, `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_CARD_TYPE`, `INVALID_STATE`, `AGENT_RUN_NOT_FOUND`.

#### `agent_approve_run`

- **Visibility:** `["app"]`-only
- **Required arguments:** `runId` (`string`).
- **Optional arguments:** `boardId`.
- **Expected result:** `{ run: AgentRun }`.
- **Side effects:** Transitions `awaiting_review` → `approved` (`actor: "user"`), advances task by one sequential stage (`column.order + 1`, `allowDone: true`) unless blocked, emits `AgentRunApproved`.
- **Validation rules:** Run must be `awaiting_review`.
- **Typical use case:** Human clicks **Approve** in Overview or Card modal after verifying code and checks.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `AGENT_RUN_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_CARD_TYPE`, `INVALID_STATE`. Not callable by the model.

**Example Workflow (Group 5):**

```json
// 1. Start run before editing code
{ "tool": "agent_start_run", "arguments": { "taskId": "KBG-12", "summary": "Implementing OAuth callback" } }
// 2. Complete run for human review after running tests
{
  "tool": "agent_complete_run",
  "arguments": {
    "runId": "run-5678",
    "status": "awaiting_review",
    "summary": "Implemented OAuth callback; pnpm test passed (42/42).",
    "touchedFiles": ["src/auth/oauth.ts", "tests/oauth.test.ts"]
  }
}
```

**Safety & Permissions:** `agent_approve_run` is `["app"]`-only and enforced in `validateAgentRunTransition`.

---

### 14.8 Group 6 — Git Integration (2 Tools)

Inspect local repository status and link verified Git context to tasks and runs.

| Tool Name        | Visibility         | Purpose                                                |
| :--------------- | :----------------- | :----------------------------------------------------- |
| `git_get_status` | `["model", "app"]` | Read-only snapshot of branch, dirty state, and commits |
| `git_link_card`  | `["model", "app"]` | Link verified commits, branch, and files to a task/run |

#### `git_get_status`

- **Visibility:** `["model", "app"]`
- **Required arguments:** None.
- **Optional arguments:** `boardId`, `commitLimit` (`int 1..30`, default `15`).
- **Expected result:** `GitWorkspaceStatus` (`available`, `workspacePath`, `branch`, `headSha`, `dirty`, `ahead`, `behind`, `modifiedFiles` max 100, `recentCommits`, `error`).
- **Side effects:** None (read-only `execFile("git", ["--no-optional-locks", ...])`, 5s timeout).
- **Validation rules:** `commitLimit` clamped `1..30`.
- **Typical use case:** Check current branch and dirty files before starting or finishing work.
- **Restrictions / failures:** Returns `{ available: false, error }` if `workspacePath` is missing/non-Git; throws `BOARD_NOT_FOUND` or `GIT_UNAVAILABLE`.

#### `git_link_card`

- **Visibility:** `["model", "app"]`
- **Required arguments:** `cardId` (`string`).
- **Optional / Nullable arguments:** `boardId`, `branch` (`<= 200`), `linkCurrentBranch` (`boolean`), `expectedBranch` (`<= 200`), `expectedWorkspacePath` (`<= 1000`), `commitShas` (`<= 20` hex SHAs, 4–64 chars), `removeCommitShas` (`<= 50`), `linkModifiedFiles` (`boolean`), `files` (`<= 30`), `runId` (`string`), `actor` (`<= 100`, default `"user"`).
- **Expected result:** `{ card, linkedBranch, addedCommits, removedCommits, addedFiles, changed, warnings }`.
- **Side effects:** Verifies `commitShas` against Git (`rev-parse` + `log -1`), updates `card.gitBranch`, `card.gitCommits` (max 50), `card.linkedFiles` (max 30), and optional `AgentRun` (`gitBranch`, `gitCommitSha`, `touchedFiles` max 100); emits `CardGitLinked` if `changed === true`.
- **Validation rules:** Target must be an active `task`; checks `expectedWorkspacePath` and `expectedBranch`; rejects non-hex, missing, or ambiguous SHAs.
- **Typical use case:** Link feature branch and verified commit SHAs after committing changes.
- **Restrictions / failures:** `BOARD_NOT_FOUND`, `CARD_NOT_FOUND`, `INVALID_CARD_TYPE`, `INVALID_STATE`, `INVALID_INPUT`, `GIT_UNAVAILABLE`, `AGENT_RUN_NOT_FOUND`.

**Example Workflow (Group 6):**

```json
// 1. Inspect workspace Git state
{ "tool": "git_get_status", "arguments": { "commitLimit": 5 } }
// 2. Link current branch and verified commit SHA to task and run
{
  "tool": "git_link_card",
  "arguments": {
    "cardId": "KBG-12",
    "runId": "run-5678",
    "linkCurrentBranch": true,
    "commitShas": ["a1b2c3d"],
    "linkModifiedFiles": true
  }
}
```

**Safety & Permissions:** Both Git tools are read-only with respect to Git history (`--no-optional-locks`, `hooksPath=/dev/null`, `GIT_TERMINAL_PROMPT=0`); they never run `git commit`, `git push`, or `git checkout`.

---

## 15. End-to-End Operating Procedures

### 15.1 Capture and Convert an Idea

1. Create an `idea` card (`kanban_create_card` with `type: "idea"`).
2. Update `ideaStatus` to `exploring` and record findings in `explorationNotes`.
3. Search existing cards (`card_search`) and knowledge (`knowledge_search`) to avoid duplicates.
4. When ready, call `card_convert` with `tasks` containing clear titles, descriptions, and acceptance criteria. The original idea becomes `converted` and stays linked to all created tasks.

### 15.2 Execute and Review a Task

1. Agent calls `project_get_context` (`taskId` + `tokenBudget`) and `instruction_get_pending`.
2. Agent inspects the task with `card_get` and repository with `git_get_status`.
3. Agent calls `agent_start_run` before editing files (passing `runId` if already created by the UI).
4. Agent implements changes, calls `agent_update_run` at milestones, and links commits via `git_link_card`.
5. Agent proposes durable architectural choices via `knowledge_propose_decision`.
6. Agent runs verification checks and calls `agent_complete_run` (`status: "awaiting_review"`).
7. Human reviews the diff, test output, and run summary in the UI, then clicks **Approve** (`agent_approve_run`) or requests changes.
8. Only after explicit human acceptance is the task moved to `Complete`.

---

## 16. Troubleshooting

| Symptom                                     | Likely Cause                                            | Safe Resolution                                                                                                     |
| :------------------------------------------ | :------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------ |
| **Plugin fails to start**                   | Node.js `< 22.13.0` or missing build                    | Run `node --version` (must be `>= 22.13.0`), then `pnpm run build && pnpm run install:plugin`.                      |
| **Wrong board displayed**                   | Active board differs from target                        | Run `kanban_list_boards` and pass `boardId` explicitly.                                                             |
| **Git status unavailable**                  | Missing or non-Git `workspacePath`                      | Set `workspacePath` in Board Settings to the repository root and re-run `git_get_status`.                           |
| **Shell action blocked/failed**             | Exit code `!= 0` or timeout (`1s..300s`)                | Inspect `ActionRun` output in Activity; fix the issue and re-run the same action or manually unblock the card.      |
| **AgentRun fails to start**                 | Card is not an active `task`, or a `blocked` run exists | Verify `type === "task"` and `archivedAt === null`; resolve any `blocked` run before retrying.                      |
| **Instruction stuck in `delivery_unknown`** | Host dispatch uncertain or 5m startup lease expired     | Check Antigravity chat first; click **Mark acknowledged** if received, or **Confirm resend** only if not received.  |
| **`CORRUPT_STORE` on startup**              | `PRAGMA quick_check` failed                             | Stop server, back up the data directory, and restore from a consistent cold backup (`kanban.db` + `-wal` + `-shm`). |

---

## 17. Operational Best Practices and Developer Commands

### 17.1 Best Practices

- **Users:** Keep one reviewable unit of work per task; pin only durable reference notes; treat `delivery_unknown` as a duplicate-prevention guard; archive instead of deleting.
- **Agents:** Always load `project_get_context` + `instruction_get_pending` at session start; search before creating cards; read with `card_get` before replacing arrays; never approve runs or decisions; never move tasks to `Complete` without explicit human confirmation.

### 17.2 Developer Verification Commands

```bash
pnpm run typecheck      # Type-check server and UI (strict TypeScript, zero any)
pnpm test               # Run Vitest suite (20 test files)
pnpm run build          # Build single-file UI (dist/ui/index.html) and server (dist/server/)
pnpm run install:plugin # Install built plugin into ~/.gemini/config/plugins/kanban-gravity
```

For fast local UI iteration from the repository root, use an absolute path for `KANBAN_APP_HTML` if the MCP server's working directory may differ from the repo root:

```bash
export KANBAN_APP_HTML="$(pwd)/dist/ui/index.html"
pnpm run build:ui
```

---

## Appendix A — Glossary

- **Active Board:** The board ID stored in `store_meta.active_board_id`, used as the default target when `boardId` is omitted.
- **AgentRun:** A durable execution record for one agent attempt on one active `task` card.
- **App-only Tool (`["app"]`):** An MCP tool callable only by the Kanban Gravity UI, hidden from the LLM/model.
- **Column Role (`Column.role`):** Semantic stage classification (`backlog`, `active`, `review`, `done`) used by `autoAdvance` independently of custom column titles.
- **Decision:** A structured Project Knowledge record (`goals`, `requirements`, `constraints`, `architecture`, `conventions`) requiring human approval.
- **PendingInstruction:** A durable user work request persisted in SQLite (`queued` → `acknowledged`), distinct from chat messages.
- **`delivery_unknown`:** A safety state indicating uncertain host dispatch; prevents automatic resending.
- **`workspacePath`:** Board-level local directory path used by read-only Git inspection and local `shell_command` actions.

---

## Appendix B — Status and Enum Reference

| Domain                  | Verified Schema Values                                                         |
| :---------------------- | :----------------------------------------------------------------------------- |
| **Card type**           | `idea`, `note`, `task`                                                         |
| **Priority**            | `low`, `medium`, `high`, `critical`                                            |
| **Idea status**         | `inbox`, `exploring`, `planned`, `converted`, `archived`                       |
| **Note status**         | `active`, `archived`                                                           |
| **Task status**         | `todo`, `preparing`, `in_progress`, `review`, `done`                           |
| **AgentRun status**     | `queued`, `running`, `awaiting_review`, `approved`, `failed`, `blocked`        |
| **Instruction status**  | `queued`, `sending`, `delivered`, `delivery_unknown`, `acknowledged`, `failed` |
| **Decision status**     | `proposed`, `approved`, `rejected`, `superseded`                               |
| **Knowledge category**  | `goals`, `requirements`, `constraints`, `architecture`, `conventions`          |
| **Column role**         | `backlog`, `active`, `review`, `done`                                          |
| **Board preset**        | `simple`, `advanced`                                                           |
| **Action kind**         | `agent_prompt`, `shell_command`                                                |
| **Agent Prompt target** | `current`, `new`, `context_only`                                               |

---

## Appendix C — Documentation Maintenance

Whenever source code changes, update `README.md`, `docs/USER_GUIDE.md`, and `plugin/skills/kanban-workflow/SKILL.md` together:

1. Verify all `registerAppTool` entries, `_meta.ui.visibility` flags, and Zod schemas in `src/server/mcp/*.ts`.
2. Verify status enums and transitions in `src/shared/types.ts` and `src/shared/agentRunState.ts`.
3. Verify SQLite `CURRENT_SCHEMA_VERSION` and recovery logic in `src/server/repositories/SqliteRepository.ts`.
4. Run `pnpm run typecheck && pnpm test && pnpm run build` before committing.
