# Kanban Gravity — Product Requirements Document (PRD)

**Project:** Kanban Gravity  
**Platform:** Antigravity  
**Nature:** Community plugin for project management and AI agent collaboration  
**Document:** Functional & Technical Specification  
**Version:** 1.0

---

## 1. Context & Product Vision

### 1.1 Overview

**Kanban Gravity** is a community plugin designed to improve how users organize their projects and collaborate with AI agents inside Antigravity.

The product must not be merely a Kanban board. It must become a true **project companion** enabling the user to:

- Organize projects and tasks.
- Quickly capture ideas and notes.
- Communicate with their AI agent.
- Easily retrieve important project information.
- Track the work actually performed by the agent.
- Preserve important decisions and project context.
- Progressively transform ideas into concrete tasks.
- Stay in control of AI-executed work.

The primary objective is to create a simple, intuitive, and fluid experience that meaningfully improves user–AI collaboration.

### 1.2 Positioning

**Kanban Gravity — Your AI Project Companion.**  
_Organize your work. Communicate with your AI. Stay in control._

Three core pillars:

1. **Communicate:** Communicate simply with your AI agent.
2. **Organize:** Organize ideas, notes, and tasks.
3. **Track:** Track project progress and agent work.

### 1.3 Product Philosophy

- Simplicity before complexity.
- Immediate onboarding.
- Clear and intuitive interface.
- Easy-to-retrieve information.
- Communication tied to project context.
- Clear distinction between what the user requests and what the agent executes.
- The user always stays in control.
- The agent must never make important decisions on the user's behalf without authorization.

Non-goals:

- Do not attempt to replicate Trello, Jira, or Linear in full.
- Do not build a complex multi-agent orchestrator.
- Priority is a simple, reliable coordination layer on top of existing Antigravity mechanisms.

---

## 2. General Operating Model

### 2.1 Two Complementary Communication Environments (Hybrid)

#### Mode A — Direct Conversation in Antigravity

The user continues chatting normally with their agent in Antigravity. When technically possible and authorized, the agent can:

- Read Kanban Gravity project information.
- Read tasks, notes, and ideas.
- Retrieve important decisions.
- Update task progress.
- Add useful information.
- Report a blocker.
- Record a proposed or validated decision according to defined rules.

The user must never be forced to go through Kanban Gravity for every interaction.

#### Mode B — Conversation from Kanban Gravity

Kanban Gravity also provides a dedicated conversation interface where the user can:

- Chat with their agent.
- Ask questions about the project.
- Request explanations, idea development, task creation, or analysis.
- Give new instructions.
- Review past exchanges.

Conversations are associated with the project and, where applicable, with a specific task or idea.

### 2.2 Fundamental Rule

Both environments must share the same structured data as much as possible:

- Tasks, messages, decisions, project information, instructions, activity history, and agent execution state.

**Technical Constraint:** The plugin must not assume it can automatically read all internal Antigravity conversations or wake an agent at will. The architecture must strictly respect the real capabilities of available APIs and integration mechanisms.

---

## 3. Functional Structure

Recommended primary navigation:

1. **Overview**
2. **Board**
3. **Ideas & Notes** (including **Project Knowledge** as a dedicated sub-view to avoid multiplying top-level tabs)
4. **Conversations**

A global **+ New Card** button must always be accessible to quickly capture an Idea, Note, or Task from anywhere in the app.

### 3.1 Overview — Dashboard

Concise project home page showing:

- Project name and short description.
- Overall progress.
- Task counts: To Do, In Progress, Awaiting Review, Done, Blocked.
- Recent activity, recent conversations, recent ideas & notes.
- Current agent work in progress.
- Next steps and active blockers.

Avoid cluttering Overview with excessive charts or statistics.

### 3.2 Board — Kanban Board

Recommended columns:

- **To Do** (`todo`)
- **Preparing** (`preparing`)
- **In Progress** (`in_progress`)
- **Review** (`review`)
- **Done** (`done`)

The **Blocked** status must be available (e.g., as a status/indicator), without necessarily being a permanent column.

Each card displays: title, card type, priority (optional), tags, due date (optional), blocker indicator, and agent activity indicator.

User capabilities: create, edit, move (drag-and-drop and quick controls), change priority, add tags, add comments, view details, link an idea or note, and view history.

**Critical Rule:** Never confuse a task's business status with the agent's execution status (e.g., a task can be `In Progress` while the agent finished a run and is `Awaiting Review`).

### 3.3 Ideas & Notes — Project Library

Users must be able to save ideas, notes, and reference information without being forced to convert them into executable tasks.

#### Three Distinct Card Types

1. **Idea:** A concept to preserve and potentially develop later (features, technical approaches, UI improvements, integrations, product evolution).
2. **Note:** Reference information to keep (reflections, documentation, technical info, URLs, observations, provisional decisions, agent-shared info). Never treated as a task.
3. **Task:** Concrete work to execute (objective, description, status, optional priority, acceptance criteria, links to related ideas/notes).

#### Quick Capture

Minimal required fields at creation: **Title**, **Content**, **Type (`idea | note | task`)**. All other fields are optional and editable later.

#### Organization

- Inbox for newly captured cards.
- Filters by type, categories, tags, full-text search, pinned/favorites, archiving, and recently modified items.

#### Converting an Idea into Tasks

Agent-assisted actions on an idea: develop the idea, analyze feasibility, identify technical implications, propose improvements, ask clarifying questions, propose an implementation plan, and create one or more tasks from the idea.

Conversion rules:

- The original idea **must be preserved** (never deleted).
- Created tasks must reference the original idea (`linkedCardIds`).
- One idea can generate multiple tasks; one task can link to multiple notes and ideas.
- A note can also be converted into an idea or a task.

#### Type-Specific Lifecycles

- **Idea:** `inbox` → `exploring` → `planned` → `converted` → `archived`
- **Note:** `active` → `archived` (plus `pinned` / `favorite` flags)
- **Task:** `todo` → `preparing` → `in_progress` → `review` → `done` (plus `blocked` status/flag)

_(Note: Existing custom board columns in the repository remain supported and preserved.)_

#### Retention Rule

The AI agent must **never** automatically delete an idea or note. All deletions require explicit user action. Archiving is always preferred over deletion.

---

## 4. Conversations

### 4.1 Project General Conversation

Each project has a general conversation space for project-wide questions, direction, analysis, instructions, and reviewing history.

### 4.2 Card-Linked Conversations

Each task and idea can have a contextual conversation. The agent receives relevant context (card content, project info, related notes, approved decisions, history, linked tasks) so the user never has to repeat context.

### 4.3 Message History

Messages are persisted and distinguish: user messages, agent messages, pending instructions, agent responses, and system events, each timestamped and linked to its project and optional card.

### 4.4 Instruction Queue (`PendingInstruction`)

Because the plugin cannot always push an instruction directly to an inactive or disconnected agent, instructions sent from Kanban Gravity support explicit queue states:

- `queued`: instruction saved.
- `delivered`: instruction transmitted to the agent.
- `acknowledged`: instruction received and confirmed by the agent.
- `failed`: transmission failure.

Capabilities: view pending instructions, fetch instructions via MCP, acknowledge receipt, report failure, and retry transmission. **Never** present an instruction as executed merely because it was queued.

---

## 5. Project Knowledge — Structured Memory

Distinguish ephemeral conversations from durable project knowledge:

- Project goals, functional requirements, technical constraints, architecture choices, development conventions, validated decisions, important facts, and reminders.

### Decision Workflow

Statuses: `proposed` → `pending_validation` (or `proposed`) → `approved` | `rejected` | `superseded`.

- An agent proposal **must never** automatically become an approved decision.
- Only the user can approve/reject decisions.
- Each decision records: title, description, rationale, origin/author (`proposedBy`), `approvedBy`, timestamps, status, and `supersededById`.

### Context Builder

When working on a task, the agent retrieves only relevant project knowledge via a **Context Builder** rather than dumping the entire database.

---

## 6. Agent Execution Tracking (`AgentRun`)

Execution states (distinct from task business status):

- `queued`
- `running`
- `awaiting_review`
- `approved`
- `failed`
- `blocked`

Recorded per run: ID, project ID, task ID, agent/session ID, `startedAt`, `completedAt`, status, work summary, result, errors, `blockerReason`, touched files, and `conversationId`. The agent must be able to report a blocker and explain what is missing.

---

## 7. Target Technical Architecture

### 7.1 Presentation Layer

- TypeScript + React 19 (`@modelcontextprotocol/ext-apps`).
- Functional views: Overview, Board, Card Detail, Ideas & Notes, Conversations, Project Knowledge, Activity Timeline.
- Consistent UX between **Side Pane** (compact) and **Full Page** (expanded).

### 7.2 Application Layer (`src/server/services/`)

Separate business rules from React components and MCP handlers:

- `ProjectService`, `CardService` (including tasks), `ConversationService`, `KnowledgeService` (+ `ContextBuilder`), `AgentService`, `ActivityService`.

### 7.3 MCP Gateway (`src/server/mcp.ts`)

Validated with Zod, documented, and idempotent where appropriate:

- **Projects:** `project_get_overview`, `project_update`, `project_get_context`
- **Cards & Tasks:** Preserve existing `kanban_create_card`, `kanban_get_board`, `kanban_update_card`, `kanban_move_card`, `kanban_delete_card`, `kanban_list_boards`, `open_kanban`, plus `card_get`, `card_search`, `card_archive`, `card_link`, `card_convert`
- **Communication:** `conversation_add_message`, `conversation_get`, `instruction_queue`, `instruction_get_pending`, `instruction_acknowledge` (covering both project and card-scoped threads)
- **Knowledge:** `knowledge_search`, `knowledge_propose_decision`, `knowledge_approve_decision`, `knowledge_reject_decision`
- **Execution:** `agent_start_run`, `agent_update_run`, `agent_complete_run`, `agent_report_blocker`

### 7.4 Event Engine

Timestamped, identifiable, traceable `ActivityEvent` records:
`ProjectCreated`, `CardCreated`, `CardUpdated`, `CardArchived`, `CardConverted`, `TaskMoved`, `MessageAdded`, `DecisionProposed`, `DecisionApproved`, `DecisionRejected`, `AgentRunStarted`, `AgentRunCompleted`, `AgentRunFailed`, `AgentRunBlocked`, `InstructionQueued`, `InstructionDelivered`, `InstructionAcknowledged`.

### 7.5 Agent Bridge

Connects Kanban Gravity to Antigravity within real API limits (`app.callServerTool`, `app.updateModelContext`, `app.sendMessage`, `com.google.antigravity/toggle-aux-pane`), backed by the `PendingInstruction` queue when direct messaging is unavailable. Never simulate non-existent direct-wake capabilities.

### 7.6 Persistence Layer

- Introduce a `StoreRepository` abstraction so services are storage-agnostic.
- V1 keeps atomic JSON storage (`boards.json` migrated `v1 → v2` with automatic `.bak` backup).
- SQLite migration (transactions, integrity constraints, structured search, concurrent writes, controlled migrations) is planned for **P2**.

---

## 8. Recommended Data Models

- **Project / Board:** `id`, `name`, `description`, `status`, `workspacePath`, `keyPrefix`, `createdAt`, `updatedAt`
- **ProjectCard:** `id`, `projectId`, `type` (`idea | note | task`), `title`, `content`, `tags`, `category`, `linkedCardIds`, `linkedFiles`, `createdAt`, `updatedAt`, `archivedAt` + type-specific fields (`Idea`: `ideaStatus`, `explorationNotes`; `Note`: `noteStatus`, `pinned`, `favorite`; `Task`: `columnId`, `order`, `taskStatus`, `priority`, `dueDate`, `acceptanceCriteria`, `checklist`, `notes`, `assignee`)
- **Message:** `id`, `projectId`, `cardId?`, `conversationId`, `authorType` (`user | agent | system`), `content`, `createdAt`, `metadata?`
- **Decision:** `id`, `projectId`, `title`, `description`, `rationale`, `status` (`proposed | approved | rejected | superseded`), `proposedBy`, `approvedBy?`, `supersededById?`, `createdAt`, `updatedAt`
- **AgentRun:** `id`, `projectId`, `taskId`, `status`, `startedAt`, `completedAt?`, `summary`, `result?`, `error?`, `blockerReason?`, `touchedFiles?`, `conversationId?`
- **PendingInstruction:** `id`, `projectId`, `taskId?`, `conversationId?`, `content`, `status` (`queued | delivered | acknowledged | failed`), `createdAt`, `deliveredAt?`, `acknowledgedAt?`, `retryCount`, `error?`
- **ActivityEvent:** `id`, `projectId`, `cardId?`, `eventType`, `actor`, `payload`, `createdAt`

---

## 9. UX & Design Principles

- Short navigation, clear visual hierarchy, minimal forms, quick capture, slide-over/modal details without unnecessary page transitions, Side Pane / Full Page consistency.
- Project creation: ask only `name` and optional `description` initially.
- Card creation: quick form with `title`, `content`, `type` (`idea | note | task`).
- Card detail: hide empty optional blocks to keep the UI lightweight.

---

## 10. Security & Reliability

### 10.1 Shell Execution (`actionRunner.ts`)

- Never inject card data directly into a shell command string (`{{card.*}}` interpolation into `/bin/sh -c` or `cmd.exe /c` must be eliminated).
- Prefer direct binary execution without a shell interpreter (`shell: false`) or strict separation of command and data via `KANBAN_*` environment variables.
- Command allowlisting where applicable, strict parameter validation, directory restriction, filtered environment variables, user confirmation for sensitive operations, and clear display of command + `cwd`.
- Never treat `path.resolve` alone as a security sandbox.

### 10.2 Data Reliability & Retention

- Schema validation (Zod), explicit error handling, atomic writes, duplicate protection, stable IDs, backed-up migrations, concurrency tests.
- Never auto-delete ideas, notes, conversations, decisions, or event history; prefer archiving and enforce referential integrity on explicit deletion.

---

## 11. Scope & Prioritization

- **P0 — Foundations:** Audit existing repo, preserve working features, fix TypeScript/build issues, secure shell execution, add UI delete confirmations, establish regression tests.
- **P1 — V1 Core Features:**
  - Project management (create, Overview, settings).
  - Kanban (create/edit/move tasks, statuses including Blocked, card detail).
  - Ideas & Notes (quick capture for all 3 types, search, tags, favorites/pinned, archive, Idea → Task conversion, card links).
  - Conversations (project general thread, card threads, message history, `PendingInstruction` queue).
  - Agent sync (MCP access to project/tasks/ideas/notes, agent updates, pending instructions, `AgentRun` tracking).
  - Project Knowledge V1 (decisions with `proposed → approved/rejected` validation workflow, `ContextBuilder`).
- **P2 — Evolutions:** SQLite persistence migration, advanced Project Knowledge, richer Agent Bridge, notifications, advanced search, full timeline, Git integration.
- **P3 — Future:** Multi-agent coordination, complex automations, advanced reporting, external integrations, multi-user collaboration.

---

## 12. V1 Acceptance Criteria

1. **Capture an Idea:** `+ New Card` → `Idea` → write & save → persisted and retrievable later.
2. **Capture a Note:** `+ New Card` → `Note` → write & save → available in library and searchable.
3. **Convert Idea to Task:** Open idea → ask agent to develop → agent proposes plan → create linked tasks → original idea remains intact and linked to tasks.
4. **Communicate from a Task:** Open task → send message → agent receives relevant context → agent responds → history persisted to task & project.
5. **Queue Instruction from UI:** Write instruction → saved as `Queued` when agent unavailable → agent fetches via MCP → acknowledges receipt (`Acknowledged`). Clearly distinguishes queued vs acknowledged.
6. **Track Agent Work:** Agent starts run (`Running`) → finishes (`Awaiting Review`) → user reviews and approves (`Approved`) or requests changes. Task is not auto-completed without validation.
7. **Preserve a Decision:** Agent proposes decision (`Proposed`) → user validates → becomes official (`Approved`). Agent proposals are never confused with approved decisions.

---

## 13. Guiding Development Rules

1. Do not rewrite the project without justification.
2. Do not delete existing functionality without validation.
3. Do not multiply dependencies unnecessarily.
4. Do not overcomplicate the UI.
5. Do not mix ideas, notes, and tasks in an incoherent business model.
6. Do not auto-approve agent-proposed decisions.
7. Do not confuse instruction delivery with execution.
8. Do not confuse agent run completion with task completion.
9. Do not auto-delete user information.
10. Do not claim to use an Antigravity capability that does not exist.
11. Keep a testable, evolvable architecture.
12. Prefer progressive, documented changes.
