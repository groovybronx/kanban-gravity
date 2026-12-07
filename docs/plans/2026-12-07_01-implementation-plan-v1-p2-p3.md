# Kanban Gravity — Complete Implementation Plan (V1, P2 & P3)

This document captures the full, end-to-end technical roadmap for evolving **Kanban Gravity** from its `0.1.0` baseline into **V1**, **P2**, and **P3**, based on the repository audit and [docs/PRD.md](./PRD.md).

> **Tracking Rule:** Every step and sub-task below must be checked off (`[x]`) and verified against its validation criteria before moving to the next step.

---

## 1. Repository Audit Summary (Baseline `0.1.0`)

- **Build & Test Health:**
  - `pnpm test`: **15/15 tests passing** across `tests/store.test.ts` (6), `tests/mcp.test.ts` (3), `tests/actionRunner.test.ts` (4), `tests/template.test.ts` (2).
  - `pnpm typecheck`: **Failing with 2 errors** in `src/ui/hooks/useKanbanApp.ts` (L458 `_meta` on `app.sendMessage`, L520 custom `com.google.antigravity/toggle-aux-pane` method on `app.request`).
- **Backend & Storage:**
  - `src/shared/types.ts`: `KanbanStoreSchema` (`version: 1`) with single `Card` model.
  - `src/server/store.ts`: Single atomic JSON file `<dataDir>/boards.json` with in-process FIFO queue (`enqueue`), no migrations, no `.tmp` cleanup on error.
  - `src/server/mcp.ts`: `StdioServerTransport` + `ui://kanban-gravity/app.html` + 13 `registerAppTool` tools (7 `["model", "app"]`, 6 `["app"]`).
  - `src/server/actionRunner.ts`: Executes `/bin/sh -c` / `cmd.exe /c` with raw `{{card.*}}` template interpolation (shell injection risk), unrestricted `cwd`, full `process.env` inheritance, and a `SIGKILL` timeout bug.
- **Frontend UI:**
  - `src/ui/App.tsx`: 4 tabs (`pipeline`, `board`, `actions`, `history`).
- **Verified Antigravity Capabilities:**
  - `app.callServerTool`, `app.updateModelContext`, `app.sendMessage` (`current` / `new` when `canMessage` is true), and `com.google.antigravity/toggle-aux-pane`. No API exists to read internal Antigravity chats or wake agents on demand.

---

## 2. Gap Analysis

| Area                              | Current State                                                            | Gap                                                            | Target Change                                                                                                                       | Priority | Risk                                                                                |
| :-------------------------------- | :----------------------------------------------------------------------- | :------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- | :------- | :---------------------------------------------------------------------------------- |
| **Typecheck & Shell Security**    | 2 TS errors; `/bin/sh -c` with `{{card.*}}` interpolation; `SIGKILL` bug | Command injection vector; env leak; orphaned processes         | Fix `ext-apps` typing; remove `{{card.*}}` shell interpolation in favor of `KANBAN_*` env vars; filter env; process-group `SIGKILL` | **P0**   | Existing `shell_command` templates using `{{card.*}}` will need `KANBAN_*` env vars |
| **UI Safety & Drag UX**           | Immediate deletes; errors hidden behind modals; `onDragLeave` flicker    | Accidental data loss; silent modal errors                      | Add delete confirmations; render errors inside modals; fix `onDragLeave`                                                            | **P0**   | Low                                                                                 |
| **Typed Card Model & Retention**  | Single `Card` tied to Kanban columns                                     | No `idea`/`note`/`task` separation, archiving, or card links   | `ProjectCard` (`idea \| note \| task`), type-specific lifecycles, `archivedAt`, `linkedCardIds`, `v1 → v2` migration                | **P1**   | Must preserve all existing `v1` boards/cards                                        |
| **Overview Dashboard**            | Absent (`board.description` unused)                                      | No project health summary                                      | `OverviewTab.tsx` with task counts, active agent runs, blockers, recent notes/activity                                              | **P1**   | Side-pane density                                                                   |
| **Ideas & Notes + Conversion**    | `+ Idea` creates a Kanban task; notes buried in `CardModal`              | No library, search, pins/favorites, or Idea → Task conversion  | `IdeasNotesTab.tsx` + `CardService.convertIdeaToTasks` keeping original idea intact                                                 | **P1**   | Navigation overlap with `PipelineTab`                                               |
| **Board & Blocked State**         | 7 fixed stages; no search/filter; no Blocked state                       | Cannot filter board or distinguish blocked vs running          | Search/filter bar, `Blocked` indicator, separate task status vs `AgentRun` status                                                   | **P1**   | Narrow `276px` lane width                                                           |
| **Conversations & Queue**         | Outbound `sendMessage` / clipboard + `conversationId` text               | No project/card threads; no `PendingInstruction` queue         | `ConversationsTab.tsx` + `Message` & `PendingInstruction` (`queued/delivered/acknowledged/failed`)                                  | **P1**   | User confusion between live chat and queued instructions                            |
| **Agent Execution Tracking**      | Basic `ActionRun` (`dispatched/success/failed`)                          | No `Running → Awaiting Review → Approved` or blocker reporting | `AgentRun` model + `agent_*` MCP tools + review UI in `CardModal`                                                                   | **P1**   | Visual clutter on cards                                                             |
| **Project Knowledge & Decisions** | Absent (flat `linkedFiles` strings only)                                 | No durable memory or decision approval workflow                | `Decision` (`proposed → approved/rejected/superseded`) + `KnowledgePanel` + `ContextBuilder`                                        | **P1**   | Agent must never auto-approve decisions                                             |
| **Services, Events & Storage**    | Logic in `mcp.ts`; `boards.json` `v1`                                    | Tight coupling; no unified event log; no repository interface  | Extract `src/server/services/*`, add `ActivityEvent`, add `StoreRepository` on JSON `v2`                                            | **P1**   | Over-engineering if rewritten wholesale                                             |
| **SQLite, Git & Notifications**   | JSON file only                                                           | Concurrent multi-process writes, Git context, alerts           | SQLite `StoreRepository`, Git integration, notifications, full timeline                                                             | **P2**   | Out of V1 scope                                                                     |
| **Multi-Agent & Collaboration**   | Single-user, single-agent                                                | Orchestration, external tools, multi-user                      | Multi-agent coordination, automations, reporting, external integrations                                                             | **P3**   | Out of V1 scope                                                                     |

---

## 3. Target Architecture

1. **Presentation Layer (`src/ui/`)**:
   - Primary tabs: **Overview**, **Board**, **Ideas & Notes** (with **Project Knowledge** sub-view), **Conversations**.
   - Secondary header menu/drawer for **Actions** (stage configuration) and **Activity/History** to keep the Side Pane uncluttered.
   - Global **+ New Card** button in header for instant `Idea | Note | Task` capture.
2. **Application Layer (`src/server/services/`)**:
   - `CardService`, `ConversationService`, `KnowledgeService` (with `ContextBuilder`), `AgentService`, `ActivityService`.
   - `EventEngine` recording timestamped `ActivityEvent` items.
3. **MCP Gateway (`src/server/mcp.ts`)**:
   - Preserve all 13 existing tools (`open_kanban`, `kanban_*`) for backward compatibility.
   - Add V1 tools with Zod validation and strict `["model", "app"]` vs `["app"]` visibility.
4. **Agent Bridge (`src/ui/hooks/useKanbanApp.ts` + MCP)**:
   - Hybrid dispatch: direct `app.sendMessage` / `app.updateModelContext` when `canMessage` is available, paired with `PendingInstruction` persistence for asynchronous pickup via MCP.
5. **Persistence Layer (`src/server/repositories/` + `store.ts`)**:
   - `StoreRepository` interface backed by atomic JSON (`boards.json` `v2`) in V1 with automatic `boards.v1.bak.json` backup before `v1 → v2` migration, and SQLite in P2.

---

## 4. V1 Implementation Plan (P0 & P1)

### Step 1 (P0) — Typecheck, Shell Security & UI Guardrails

- **Files:** `src/ui/hooks/useKanbanApp.ts`, `src/server/actionRunner.ts`, `src/server/mcp.ts`, `src/ui/components/CardModal.tsx`, `src/ui/components/BoardModals.tsx`, `src/ui/components/ActionsTab.tsx`, `src/ui/components/BoardTab.tsx`, `src/ui/styles.css`, `tests/actionRunner.test.ts`.
- **Tasks:**
  - [x] Fix the 2 TypeScript errors in `src/ui/hooks/useKanbanApp.ts` without `any`, and check `isError` on `app.updateModelContext`.
  - [x] Remove `renderActionTemplate` interpolation on `shell_command` in `src/server/mcp.ts`; pass card/stage metadata strictly via `KANBAN_*` env vars.
  - [x] Filter `process.env` in `src/server/actionRunner.ts`, enable `detached: true` on POSIX, and fix `SIGKILL` process-group termination on timeout.
  - [x] Add explicit confirmation dialogs/two-step confirmations for `Delete card`, `Delete board`, and `Remove column`.
  - [x] Render mutation errors inside open modals and fix `onDragLeave` child-boundary detection in `BoardTab.tsx`.
  - [x] Add unit tests in `tests/actionRunner.test.ts` (empty command, filtered env, `KANBAN_*` vars, `SIGTERM`-ignoring child timeout).
- **Validation:**
  - [x] `pnpm typecheck`, `pnpm test`, and `pnpm build` pass with zero errors.

### Step 2 (P1) — V2 Data Model, Migration & Application Services

- **Files:** `src/shared/types.ts`, `src/shared/defaults.ts`, `src/server/store.ts`, `src/server/repositories/StoreRepository.ts` (new), `src/server/services/CardService.ts` (new), `src/server/services/ConversationService.ts` (new), `src/server/services/KnowledgeService.ts` (new), `src/server/services/AgentService.ts` (new), `src/server/services/ActivityService.ts` (new), `tests/store.test.ts`, `tests/services.test.ts` (new).
- **Tasks:**
  - [x] Define `version: 2` Zod schemas (`ProjectCard` with `idea | note | task`, type-specific lifecycles, `archivedAt`, `linkedCardIds`, `Message`, `PendingInstruction`, `Decision`, `AgentRun`, `ActivityEvent`).
  - [x] Implement `v1 → v2` automatic migration with `boards.v1.bak.json` backup and `.tmp` cleanup in `finally`.
  - [x] Introduce `StoreRepository` interface and adapt `KanbanStore` to implement it.
  - [x] Implement `CardService`, `ConversationService`, `KnowledgeService` (+ `ContextBuilder`), `AgentService`, and `ActivityService`.
  - [x] Add unit tests for `v1 → v2` migration, archiving, Idea → Task conversion (idea preserved), Decision workflow (never auto-approved), `PendingInstruction` lifecycle, and `AgentRun` transitions.
- **Validation:**
  - [x] `pnpm typecheck` and `pnpm test` pass with all new service & migration tests green.

### Step 3 (P1) — Enriched MCP Gateway & Agent Skill

- **Files:** `src/server/mcp.ts`, `plugin/skills/kanban-workflow/SKILL.md`, `tests/mcp.test.ts`.
- **Tasks:**
  - [x] Preserve all 13 existing MCP tools (`open_kanban`, `kanban_*`) with backward-compatible contracts.
  - [x] Add `project_get_overview`, `project_get_context` (using `ContextBuilder`).
  - [x] Add `card_get`, `card_search`, `card_archive`, `card_link`, `card_convert`.
  - [x] Add `conversation_add_message`, `conversation_get`, `instruction_queue`, `instruction_get_pending`, `instruction_acknowledge`.
  - [x] Add `knowledge_search`, `knowledge_propose_decision`, `knowledge_approve_decision` (`app`-only), `knowledge_reject_decision` (`app`-only).
  - [x] Add `agent_start_run`, `agent_update_run`, `agent_complete_run`, `agent_report_blocker`.
  - [x] Update `plugin/skills/kanban-workflow/SKILL.md` with V1 agent instructions.
  - [x] Add integration tests in `tests/mcp.test.ts` for all new tools, visibility rules, and `isError: true` paths.
- **Validation:**
  - [x] `pnpm typecheck`, `pnpm test`, and `pnpm build` pass.

### Step 4 (P1) — V1 UI: Navigation, Overview, Ideas & Notes, Enhanced Board

- **Files:** `src/ui/App.tsx`, `src/ui/hooks/useKanbanApp.ts`, `src/ui/components/OverviewTab.tsx` (new), `src/ui/components/IdeasNotesTab.tsx` (new), `src/ui/components/BoardTab.tsx`, `src/ui/components/BoardModals.tsx`, `src/ui/components/CardItem.tsx`, `src/ui/styles.css`.
- **Tasks:**
  - [x] Update primary navigation (`Overview`, `Board`, `Ideas & Notes`, `Conversations`) + secondary header access for `Actions` & `Activity`.
  - [x] Replace `+ Idea` with global **+ New Card** (`Idea | Note | Task` quick capture).
  - [x] Implement `OverviewTab.tsx` (task counts, progress, active agent runs, blockers, recent notes/activity).
  - [x] Implement `IdeasNotesTab.tsx` (Inbox, type filters, search, tags, pinned/favorites, archive toggle, Idea → Task conversion).
  - [x] Enhance `BoardTab.tsx` & `CardItem.tsx` with search/filters, `Blocked` indicator, and `AgentRun` status badge.
- **Validation:**
  - [x] `pnpm typecheck`, `pnpm test`, and `pnpm build` pass.
  - [x] Acceptance Criteria 1, 2, and 3 verified.

### Step 5 (P1) — Conversations, Project Knowledge & AgentRun Review

- **Files:** `src/ui/components/ConversationsTab.tsx` (new), `src/ui/components/KnowledgePanel.tsx` (new), `src/ui/components/CardModal.tsx`, `src/ui/hooks/useKanbanApp.ts`.
- **Tasks:**
  - [x] Implement `ConversationsTab.tsx` (project general thread + card-scoped threads + `PendingInstruction` queue with `Queued / Delivered / Acknowledged / Failed` badges and retry).
  - [x] Implement `KnowledgePanel.tsx` inside `Ideas & Notes` (durable knowledge + Decisions with explicit user `Approve` / `Reject` / `Supersede` actions).
  - [x] Upgrade `CardModal.tsx` with contextual conversation, `AgentRun` timeline (`Approve` / `Request changes`), and linked ideas/notes/tasks.
- **Validation:**
  - [x] `pnpm typecheck`, `pnpm test`, and `pnpm build` pass.
  - [x] Acceptance Criteria 4, 5, 6, and 7 verified.

### Step 6 (Final V1 Validation, Documentation & Packaging)

- **Files:** `docs/USER_GUIDE.md` (new V1 guide), `README.md`, `plugin/plugin.json`, `scripts/install-plugin.mjs`.
- **Tasks:**
  - [x] Write a new V1 `docs/USER_GUIDE.md` and update `README.md` to reflect V1 views, card types, decision workflow, and MCP tools.
  - [x] Run full verification suite (`pnpm typecheck && pnpm test && pnpm build`) and verify plugin packaging (`pnpm run install:plugin`).
  - [x] Verify all 7 Acceptance Criteria end-to-end in Antigravity (Side Pane & Full Page).
- **Validation:**
  - [x] All 7 V1 Acceptance Criteria verified and signed off.

---

## 5. P2 Implementation Plan — Persistence, Knowledge, Bridge & Git

### Step P2.1 — SQLite Persistence & Controlled Migrations

- **Files:** `src/server/repositories/SqliteRepository.ts` (new), `src/server/migrations/` (new), `src/server/store.ts`, `tests/sqliteRepository.test.ts` (new).
- **Tasks:**
  - [x] Select and integrate a reliable SQLite driver (e.g., Node built-in `node:sqlite` if supported on target Node >= 22.5, or `better-sqlite3` with packaging verification in `scripts/install-plugin.mjs`).
  - [x] Design normalized SQLite schema (`boards`, `columns`, `cards`, `card_links`, `messages`, `pending_instructions`, `decisions`, `agent_runs`, `activity_events`) with foreign keys and indexes.
  - [x] Implement `SqliteRepository` adhering to `StoreRepository` with transactional writes and FTS5 full-text search.
  - [x] Implement automatic one-time `boards.json (v2) → kanban.db` migration with `.bak` archive of `boards.json`.
- **Validation:**
  - [x] Concurrency, transaction rollback, and `JSON → SQLite` migration tests pass.

### Step P2.2 — Advanced Project Knowledge & Semantic/Tag Search

- **Files:** `src/server/services/KnowledgeService.ts`, `src/ui/components/KnowledgePanel.tsx`, `src/server/mcp.ts`.
- **Tasks:**
  - [ ] Add structured knowledge categories (`goals`, `requirements`, `constraints`, `architecture`, `conventions`).
  - [ ] Support decision superseding chains (`supersededById`) with diff/history view.
  - [ ] Enhance `ContextBuilder` with token-budget ranking (prioritizing pinned notes, approved decisions, and directly linked cards).
  - [ ] Add unified global search across cards, notes, decisions, and messages (`knowledge_search` + UI command bar).
- **Validation:**
  - [ ] Unit tests for `ContextBuilder` budget/ranking and global search queries pass.

### Step P2.3 — Richer Agent Bridge, Notifications & Full Activity Timeline

- **Files:** `src/ui/components/ActivityTimelineTab.tsx` (new), `src/ui/hooks/useKanbanApp.ts`, `src/server/services/ActivityService.ts`.
- **Tasks:**
  - [ ] Build dedicated `ActivityTimelineTab.tsx` with filters by actor (`user | agent | system`), event type, and card.
  - [ ] Add in-app notification badges for `Awaiting Review` runs, `Blocked` tasks, and `Proposed` decisions.
  - [ ] Improve `PendingInstruction` retry/backoff and delivery diagnostics.
- **Validation:**
  - [ ] Activity filtering and notification state tests pass.

### Step P2.4 — Git Integration (Read-Only Context & Branch/Commit Linking)

- **Files:** `src/server/services/GitService.ts` (new), `src/server/mcp.ts`, `src/ui/components/CardModal.tsx`.
- **Tasks:**
  - [ ] Implement safe `execFile("git", ...)` wrapper (no shell interpreter) scoped to `board.workspacePath`.
  - [ ] Link branches, recent commits, and modified files to `Task` cards and `AgentRun` records.
  - [ ] Surface Git branch/status summary in `OverviewTab` and `CardModal`.
- **Validation:**
  - [ ] Unit tests with temporary git repos verifying safe arg-array execution and no shell injection.

---

## 6. P3 Implementation Plan — Multi-Agent, Automations & External Collaboration

### Step P3.1 — Multi-Agent Coordination

- **Files:** `src/shared/types.ts`, `src/server/services/AgentService.ts`, `src/server/mcp.ts`, `src/ui/components/CardModal.tsx`.
- **Tasks:**
  - [ ] Extend `AgentRun` and `Task` with `agentRole` / `assigneeAgentId` and conflict-free run claiming (`agent_claim_task`).
  - [ ] Prevent concurrent conflicting `running` runs on the same task unless explicitly permitted.
  - [ ] Display per-agent activity attribution in `OverviewTab` and `ActivityTimelineTab`.
- **Validation:**
  - [ ] Concurrent claim tests and multi-agent attribution tests pass.

### Step P3.2 — Event-Driven Automations & Outbox Reliability

- **Files:** `src/server/services/AutomationService.ts` (new), `src/server/services/OutboxService.ts` (new), `src/ui/components/ActionsTab.tsx`.
- **Tasks:**
  - [ ] Implement transactional Outbox pattern for reliable event propagation across components.
  - [ ] Add declarative automation rules (e.g., on `AgentRunCompleted` → notify; on `TaskMoved` → queue context update) with explicit user opt-in.
  - [ ] Enforce strict guardrails: automations may never auto-approve decisions or auto-delete user data.
- **Validation:**
  - [ ] Outbox retry and guardrail tests pass.

### Step P3.3 — Advanced Reporting, External Integrations & Multi-User Sync

- **Files:** `src/server/services/ReportService.ts` (new), `src/server/integrations/` (new), `src/ui/components/OverviewTab.tsx`.
- **Tasks:**
  - [ ] Add project velocity, cycle time, and agent review turnaround reports (exportable Markdown/JSON).
  - [ ] Add optional pluggable adapters for external trackers (e.g., GitHub Issues / PR sync).
  - [ ] Add multi-user attribution (`actorId`, `approvedBy`, conflict resolution) for shared boards.
- **Validation:**
  - [ ] Report generation, adapter mock tests, and multi-user conflict tests pass.
