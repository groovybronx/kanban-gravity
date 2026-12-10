# Kanban Gravity — V1 User Guide & Operating Manual

**Kanban Gravity** (`v1.0.0`) is an Antigravity **MCP App** plugin that turns your Antigravity Side Pane (`aux_pane`) and Full-Page Sidebar (`global`) into a persistent **AI Project Companion**.

Beyond a classic Kanban board, V1 brings together:

- **Project Overview** for instant health metrics, blockers, and active agent work.
- **Typed Cards (`Idea`, `Note`, `Task`)** with dedicated lifecycles, bidirectional linking, and archive-first retention.
- **Ideas & Notes Library + Project Knowledge** for durable memory and human-approved architectural decisions.
- **Contextual Conversations & Pending Instruction Queue** for asynchronous and live collaboration with Antigravity agents.
- **Agent Execution Tracking (`AgentRun`)** with explicit human review (`Approve` / `Request changes`).
- **Stage-Linked Actions** (`agent_prompt` and security-hardened `shell_command`).

---

## 1. Installation & Launching

### Prerequisites

- **Node.js `>= 22.13.0`** (required for built-in `node:sqlite` without experimental flags)
- **pnpm**
- **Antigravity IDE**

If the launcher (`plugin/bin/kanban-server`) detects an older Node.js runtime, it refuses to start before initializing the server and prints the detected version, the required `22.13.0` minimum, and remediation instructions.

### Build & Install

```bash
pnpm install
pnpm run build
pnpm run install:plugin
```

`pnpm run install:plugin` bundles the compiled server, single-file UI, manifest, launcher, and `kanban-workflow` skill into `~/.gemini/config/plugins/kanban-gravity/`.

### Opening Kanban Gravity in Antigravity

- **From Chat (Side Pane):** Ask your agent `"Open the Kanban Gravity board in the side pane"` (invokes `open_kanban`).
- **From Sidebar (Full Page):** Click the **Kanban Gravity** icon in the Antigravity sidebar for the full-width layout.
- **Toggle Side Pane:** Use the pane toggle button in the plugin header when switching between compact and wide views.

---

## 2. Navigation & Core Views

The top navigation bar provides four primary views, plus a global **+ New Card** button and secondary access to **Actions** and **Activity**:

### 2.1 Overview (`Overview`)

A live project dashboard summarizing:

- **Task Progress & Counts:** Total tasks, stage distribution, and completion progress.
- **Active Agent Runs:** Runs currently `running` or `awaiting_review`.
- **Blockers:** Tasks marked as `Blocked` with their blocker reason.
- **Recent Notes & Activity:** Latest project notes and timestamped `ActivityEvent` entries.

### 2.2 Board (`Board`)

The customizable Kanban execution pipeline (default 7 stages: `Backlog → Plan → Develop → Test → UAT → Deploy → Complete`):

- **Drag-and-Drop & Quick Progression:** Drag task cards across columns or use quick stage controls.
- **Search & Filters:** Filter tasks by keyword, tag, priority, blocked state, or active agent run.
- **WIP Limits:** Visual indicators when a column exceeds its configured Work-In-Progress limit.
- **Status Separation:** Task column/business status, `Blocked` indicators, and `AgentRun` status badges (`Running`, `Awaiting Review`, `Approved`, `Failed`, `Blocked`) are tracked independently—an agent finishing a run never auto-completes a task without your validation.

### 2.3 Ideas & Notes (`Ideas & Notes`) + Project Knowledge

A structured library for non-task knowledge so ideas and notes never clutter the execution board:

- **Type & State Filters:** Filter by `All`, `Ideas`, `Notes`, `Pinned`, tags, full-text search, or toggle archived items.
- **Idea → Task Conversion:** Open any `Idea` and convert it into one or more `Task` cards (manually or after asking an agent to draft a plan). **The original idea is preserved intact** and automatically linked bidirectionally to the created tasks.
- **Project Knowledge (`Decisions`):**
  - Agents can propose architectural or product decisions via `knowledge_propose_decision`.
  - Every agent-proposed decision starts with status **`Proposed`** and is visually distinct from approved decisions.
  - Only you (in the UI) can **`Approve`**, **`Reject`**, or **`Supersede`** a decision. Agents can never auto-approve decisions.

### 2.4 Conversations (`Conversations`)

Persistent project and card-scoped communication paired with an asynchronous instruction queue:

- **Project Thread & Card Threads:** Review and post messages at the project level or scoped to a specific card.
- **Pending Instruction Queue:** When an agent is unavailable or in a conversation-less (`global`) view, instructions are persisted as **`Queued`**.
  - Status lifecycle: `Queued` → `Sending` → `Delivered` → `Acknowledged` (or `Failed` with exponential backoff & one-click **Retry**).
  - **Uncertain Delivery (`delivery_unknown`):** If the host send succeeds or times out but post-send persistence fails (or a server restart interrupts an in-flight `Sending` instruction), the instruction transitions to `delivery_unknown`. Kanban Gravity **never** auto-resends `delivery_unknown` instructions to avoid duplicate agent execution—explicit human **`Resend`** (`allowResendUnknown`) or **`Mark Acknowledged`** recovery is provided in the UI.
  - Queueing an instruction is strictly distinguished from agent acknowledgment and execution.

### 2.5 Secondary Views: Actions & Activity

Accessible from the header menu so the Side Pane stays uncluttered:

- **Actions:** Configure per-stage `agent_prompt` and `shell_command` actions, reorder/rename/recolor columns, and adjust WIP limits.
- **Activity / History:** Inspect chronological action runs and project activity events.

---

## 3. Creating, Managing & Reviewing Cards

### Global `+ New Card`

Click **`+ New Card`** in the header from any tab to quickly capture:

- **Idea:** Early concepts, feature proposals, or explorations.
- **Note:** Technical notes, research findings, or reusable references (can be pinned for priority inclusion in agent context).
- **Task:** Actionable work placed directly on the Kanban board.

### Card Modal (`CardModal`)

Opening a card reveals:

- **Details & Metadata:** Title, description, priority, tags, checklist items, linked files, and notes.
- **Linked Cards:** Bidirectional links between ideas, notes, and tasks.
- **Contextual Conversation:** Card-specific message thread synced with the project's conversation history.
- **AgentRun Review Timeline:** Inspect past and active runs, touched files, summaries, and results. For runs in `Awaiting Review`, explicitly **`Approve`** or **`Request changes`**.

### Data Retention & Safety Guardrails

- **Archive-First:** Archiving a card (`archivedAt`) hides it from active views while preserving full project history.
- **Two-Step Delete Confirmations:** Destructive actions (`Delete card`, `Delete board`, `Remove column`) require explicit confirmation in the UI.

---

## 4. Stage-Linked Actions & Security Model

Each board column can define a stage-linked action triggered explicitly from a card:

### 4.1 Agent Prompt (`agent_prompt`)

Renders Handlebars-style template variables and dispatches the prompt to Antigravity (`current` conversation, `new` conversation, or `context_only` via `updateModelContext`, with clipboard fallback in `global` mode).

Supported template variables:

| Variable                  | Description                                    |
| :------------------------ | :--------------------------------------------- |
| `{{card.id}}`             | Card identifier (e.g., `KB-12`)                |
| `{{card.title}}`          | Card title                                     |
| `{{card.description}}`    | Card description                               |
| `{{card.notes}}`          | Card notes                                     |
| `{{card.priority}}`       | Priority (`low`, `medium`, `high`, `critical`) |
| `{{card.tags}}`           | Comma-separated tags                           |
| `{{card.linkedFiles}}`    | Comma-separated linked file paths              |
| `{{card.checklist}}`      | Formatted checklist items                      |
| `{{column.id}}`           | Stage/column ID                                |
| `{{column.title}}`        | Stage/column display title                     |
| `{{board.id}}`            | Board ID                                       |
| `{{board.name}}`          | Board name                                     |
| `{{board.description}}`   | Board description                              |
| `{{board.workspacePath}}` | Linked workspace path                          |

### 4.2 Shell Command (`shell_command`)

Executes a local command in the board's `workspacePath` with a configurable timeout, 64 KiB output capture, and exit-code logging.

> **Security Hardening (V1):** To prevent shell command injection, `shell_command` actions **never** interpolate `{{card.*}}` placeholders into the command string. Instead, all card, stage, and board metadata is passed strictly via environment variables with a filtered `process.env` and process-group timeout termination (`SIGKILL` on POSIX):
>
> - `KANBAN_BOARD_ID`, `KANBAN_BOARD_NAME`, `KANBAN_WORKSPACE_PATH`
> - `KANBAN_CARD_ID`, `KANBAN_CARD_TITLE`, `KANBAN_CARD_DESCRIPTION`, `KANBAN_CARD_NOTES`, `KANBAN_CARD_PRIORITY`, `KANBAN_CARD_TAGS`, `KANBAN_CARD_FILES`
> - `KANBAN_STAGE_ID`, `KANBAN_STAGE_TITLE`
>
> Example command: `echo "Running checks for $KANBAN_CARD_ID: $KANBAN_CARD_TITLE" && pnpm test`

---

## 5. SQLite Storage, Migrations, Backup & Crash Recovery

- **Database Location:** `${PLUGIN_DATA}/kanban.db` (defaults to `~/.gemini/config/plugins/kanban-gravity/data/kanban.db`, or overridden via `--data-dir <path>` or `KANBAN_DATA_DIR`; note that `--data-dir` takes precedence over `KANBAN_DATA_DIR`, and the shipped plugin launcher passes `--data-dir`).
- **WAL Mode & Integrity:** Runs on Node's built-in `node:sqlite` in `WAL` journal mode with `PRAGMA foreign_keys = ON`, `PRAGMA synchronous = NORMAL`, `PRAGMA busy_timeout = 5000`, and startup `PRAGMA quick_check`.
- **Versioned Schema Migrations:** Schema upgrades are tracked via `store_meta.schema_version` (currently `5`) inside `BEGIN IMMEDIATE` transactions, including partial unique indexing (`idx_agent_runs_one_active_per_task`) and FTS5 index rebuilds (`fts_entries`).
- **Cold-Start `boards.json` Migration:** If `kanban.db` is empty and a legacy `boards.json` (`v1` or `v2`) is present, Kanban Gravity migrates it once into SQLite and preserves `.bak` backups (`boards.v1.bak.json`, `boards.v2.bak.json`, `boards.json.migrated.bak`).
- **Backup & Restore:** Because SQLite runs in WAL mode, stop the MCP server (or close Antigravity) before copying `kanban.db` (along with any `-wal`/`-shm` sidecars) to back up or restore your workspace data.
- **Idempotent Startup Crash Recovery:** On startup, any `PendingInstruction` left in `sending` without a recorded attempt (`last_attempt_at IS NULL`) or with an expired 5-minute lease is transitioned to `delivery_unknown` (never silently re-sent), and any orphaned `queued` or `running` `AgentRun` (whose task card is missing or archived) is recovered to `blocked` with an `AgentRunBlocked` audit activity event.

---

## 6. Collaborating with Antigravity Agents

Kanban Gravity ships with the **`kanban-workflow`** skill (`plugin/skills/kanban-workflow/SKILL.md`), which teaches Antigravity agents how to:

1. Call `project_get_context` and `instruction_get_pending` before starting a task.
2. Acknowledge picked-up instructions with `instruction_acknowledge`.
3. Track execution cleanly via `agent_start_run` → `agent_update_run` → `agent_complete_run` (or `agent_report_blocker` if blocked).
4. Propose durable architectural decisions via `knowledge_propose_decision` for your explicit review.
5. Prefer `card_archive` over `kanban_delete_card` so no project knowledge is lost.

### `AgentRun` Deduplication & Pipeline Role Resolution

- **Single Active Run per Task:** Only one concurrency-exclusive active `AgentRun` (`queued`, `running`, `blocked`) is allowed per `(board_id, task_id)` at both the service layer and SQLite partial unique index level. Re-starting without a `runId` reuses an existing `running` run idempotently or promotes an existing `queued` run to `running`, while starting a new run while `blocked` is rejected until unblocked (`awaiting_review` runs do not block starting a new run).
- **Pipeline Role Resolution:** Automated stage progression resolves column roles (`backlog`, `active`, `review`, `done`) using the explicit `Column.role` field first, falling back to column ID/title heuristics only when `role` is unset—preventing custom column IDs from misrouting tasks.

### MCP Tools Summary

- **Model & App Tools (25):** `open_kanban`, `kanban_list_boards`, `kanban_get_board`, `kanban_create_card`, `kanban_move_card`, `kanban_update_card`, `kanban_delete_card`, `project_get_overview`, `project_get_context`, `card_get`, `card_search`, `card_archive`, `card_link`, `card_convert`, `conversation_add_message`, `conversation_get`, `instruction_queue`, `instruction_get_pending`, `instruction_acknowledge`, `knowledge_search`, `knowledge_propose_decision`, `agent_start_run`, `agent_update_run`, `agent_complete_run`, `agent_report_blocker`.
- **App-Only Tools (12, UI-exclusive guardrails):** `kanban_create_board`, `kanban_update_board`, `kanban_delete_board`, `kanban_save_columns`, `kanban_record_action_run`, `kanban_run_shell_action`, `instruction_mark_delivered`, `instruction_fail`, `knowledge_approve_decision`, `knowledge_reject_decision`, `knowledge_supersede_decision`, `agent_approve_run`.

---

## 7. Local Development Tips

```bash
pnpm run typecheck   # Strict TypeScript checks (server + UI)
pnpm test            # Run full Vitest suite
pnpm run build       # Build single-file UI + compiled MCP server
```

To iterate on the UI without reinstalling the plugin after every edit:

```bash
export KANBAN_APP_HTML="./dist/ui/index.html"
pnpm run build:ui
```
