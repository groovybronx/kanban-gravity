# Implementation Plan — DDD-49: Enable Autonomous Agent Usage & Comprehension of Kanban Gravity (Skill, MCP & AgentRun)

**Card:** `DDD-49` (Board: `ddd`, Stage: `Plan`, Priority: `high`)  
**Consolidates & supersedes:** `DDD-35` (archived), `DDD-39` (archived)  
**Baseline:** `main` (includes `DDD-24` PR #7 and `DDD-42` PR #8)

---

## 1. Goal & Architectural Summary

Make Kanban Gravity self-explanatory and frictionless for autonomous AI agents across Antigravity sessions by:

1. **MCP Initialization & Tool Guidance (`src/server/mcp.ts`, `src/server/formatters.ts`)**: Providing concise `instructions` on `McpServer` initialization, action-oriented tool descriptions (_when_ to call each tool), and completing the remaining `content[0].text` parity (`git_get_status`, `kanban_get_board`).
2. **Proactive Skill Protocol (`plugin/skills/kanban-workflow/SKILL.md`)**: Rewriting the skill frontmatter `description` with proactive triggers and replacing the passive tool catalog with a deterministic 7-stage autonomous execution loop with token-budget and anti-duplication guardrails.
3. **Streamlined `AgentRun` Lifecycle (`src/server/services/AgentService.ts`, `src/ui/hooks/useKanbanApp.ts`, `src/ui/components/OverviewTab.tsx`, `src/ui/components/CardModal.tsx`)**: Auto-creating/queuing an `AgentRun` when an `agent_prompt` column action is dispatched, injecting `{{runId}}` into the rendered prompt, preventing duplicate active runs per task, and surfacing inline `Approve` / `Fail` / `Cancel` controls, stale-run indicators, and `in_progress` tasks lacking an active run in `OverviewTab`.
4. **Aligned Default Prompts (`src/shared/defaults.ts`)**: Updating default column action `promptTemplate` values (`Backlog`, `Plan`, `Develop`, `Test`, `UAT`, `Review`) to follow the autonomous protocol while preserving strict HITL invariants (`Complete`/`done` requires human confirmation; `Decision` remains `proposed` until user approval).
5. **End-to-End Validation (`tests/mcp.test.ts`, `tests/acceptance.test.ts`)**: Auditing stage automations (`DDD-25`, `DDD-30`, `DDD-32`) and adding comprehensive tests covering MCP initialization `instructions`, `git_get_status` text output, `AgentRun` deduplication/lifecycle, and full workflow progression.

---

## 2. Step-by-Step Implementation & Files to Touch

### Step 1 — MCP Server `instructions`, Tool Descriptions & Remaining Text Parity

- **Files:** `src/server/mcp.ts`, `src/server/formatters.ts`
- **Changes:**
  1. Pass `instructions` in `new McpServer({ name: "kanban-gravity", version: "1.0.0" }, { instructions: ... })` summarizing the autonomous session-start protocol (`project_get_context` + `instruction_get_pending`), `AgentRun` tracking (`agent_start_run` -> `agent_update_run` -> `agent_complete_run`), `knowledge_propose_decision`, and strict HITL rules (`Complete`/`done` requires user confirmation). Keep it concise (< ~1,200 chars) to respect context budgets.
  2. Refine descriptions on core tools (`project_get_context`, `instruction_get_pending`, `agent_start_run`, `agent_update_run`, `agent_complete_run`, `knowledge_propose_decision`, `git_get_status`, `git_link_card`, `kanban_move_card`) to state _when_ the agent should invoke them.
  3. Add `formatGitStatusText(status)` in `src/server/formatters.ts` (bounded list of modified files and recent commits, graceful fallback when Git is unavailable) and use it in `git_get_status` in `src/server/mcp.ts`. Review `formatBoardSummaryText(view)` for `kanban_get_board` to ensure column/run summaries are clear without bloating output.
  4. Keep `structuredContent` completely unchanged on all tools.

### Step 2 — `AgentRun` Lifecycle, Deduplication & UI Tracking

- **Files:** `src/server/services/AgentService.ts`, `src/server/mcp.ts`, `src/shared/template.ts`, `src/ui/hooks/useKanbanApp.ts`, `src/ui/components/OverviewTab.tsx`, `src/ui/components/CardModal.tsx`
- **Changes:**
  1. **Backend (`AgentService.ts` & `mcp.ts`)**:
     - Support creating a `queued` run (e.g., via `agent_start_run` with optional `status: "queued"` or dedicated `startRunWithTransition` / `queueRun` path) and add/expose `failRun` / `cancelRun` (or extend `completeRun` / `agent_update_run`) so stale or unwanted runs can be resolved cleanly from UI and MCP.
     - **Deduplication:** In `startRunWithTransition`, if `runId` is provided or if the target task already has an active (`queued` or `running`) run, promote/reuse that run (updating `status: "running"`, `summary`, `agentSessionId`, `conversationId`, `gitBranch`, `gitCommitSha`) instead of creating a duplicate active run.
     - Ensure `stageTransition` still advances `backlog`/`plan` tasks to `develop` (`in_progress`) when transitioning from `queued` to `running` (respecting `autoAdvance !== false`).
  2. **UI Dispatch (`useKanbanApp.ts`, `template.ts`)**:
     - Before rendering `column.action.promptTemplate` for an `agent_prompt` action in `runColumnAction`, create/queue an `AgentRun` via `agent_start_run` (with `status: "queued"`, `autoAdvance: false` so `Backlog`/`Plan` actions don't prematurely move the card to `Develop`), inject `{{runId}}` into template variables, and pass `runId` to `kanban_record_action_run` / `summary` if applicable.
     - Add handler callbacks in `useKanbanApp.ts` for inline run resolution (`approve`, `fail`, `cancel`) calling the corresponding MCP tools and refreshing board state.
  3. **UI Surfaces (`OverviewTab.tsx`, `CardModal.tsx`)**:
     - In `OverviewTab.tsx`, render inline `Approve` (for `awaiting_review`), `Fail`, and `Cancel` actions on active runs, plus a stale-run badge/indicator (e.g., runs older than a configurable threshold such as 30m/2h).
     - Surface `in_progress` tasks that have no active `AgentRun` in `OverviewTab.tsx` with a quick link/action so the section never looks misleadingly empty when tasks were moved manually.
     - Ensure `CardModal.tsx` reflects active/queued run status and `runId` consistently.

### Step 3 — Rewrite `SKILL.md` & Align Default Column Prompts

- **Files:** `plugin/skills/kanban-workflow/SKILL.md`, `src/shared/defaults.ts`
- **Changes:**
  1. Rewrite `SKILL.md` frontmatter `description` with proactive triggers (starting work on a project, picking up tasks, tracking progress, recording decisions, checking git/board state).
  2. Replace the passive tool catalog with a deterministic autonomous execution loop:
     - **Session Start:** `project_get_context` + `instruction_get_pending` (+ `git_get_status` when `workspacePath` is set).
     - **Task Pickup:** `agent_start_run` (passing `runId` if injected by UI, otherwise starting a run; auto-advances `backlog`/`plan` -> `develop`).
     - **Execution & Progress:** `git_link_card`, `agent_update_run` (checklist/touchedFiles), `knowledge_propose_decision` (for architectural choices; never auto-approve).
     - **Completion & Verification:** `agent_complete_run` (advances `develop` -> `test` when `outcome: "completed"`), `instruction_acknowledge`, and strict HITL gate before `Complete`/`done`.
     - **Token Budget & Anti-Duplication:** Bounded reads, `card_search` before `kanban_create_card`, `card_archive` instead of delete, and all 7 pipeline stages (`Backlog`, `Plan`, `Develop`, `Test`, `UAT`, `Deploy`, `Complete`).
  3. Update `createDefaultColumns()` in `src/shared/defaults.ts` so `Backlog`, `Plan`, `Develop`, `Test`, `UAT`, `Deploy`, and `Complete` prompts reference `{{runId}}` (when present) and the autonomous MCP protocol (`agent_start_run`, `agent_update_run`, `agent_complete_run`, `knowledge_propose_decision`, HITL gate).

### Step 4 — End-to-End Audit & Tests

- **Files:** `tests/mcp.test.ts`, `tests/acceptance.test.ts` (and `tests/template.test.ts` if `{{runId}}` template rendering is added)
- **Changes:**
  1. Test `McpServer` initialization `instructions` presence and non-empty content.
  2. Test `git_get_status` `content[0].text` formatting (clean/dirty, modified files list, recent commits, unavailable Git fallback) and `structuredContent` preservation.
  3. Test `AgentService` / MCP `agent_start_run` deduplication (reusing existing `queued`/`running` run by `runId` or `taskId`), `fail`/`cancel` transitions, and stage progression (`DDD-25` / `DDD-30` / `DDD-32` compatibility).
  4. Add an end-to-end acceptance test simulating the full autonomous loop: `project_get_context` -> `instruction_get_pending` -> `agent_start_run` -> `agent_update_run` -> `knowledge_propose_decision` (`proposed`) -> `agent_complete_run` (`awaiting_review`, stage `Test`) -> `agent_approve_run` -> HITL check.

---

## 3. Risks & Mitigations

| Risk                                                                             | Impact                                            | Mitigation                                                                                                                                                                         |
| :------------------------------------------------------------------------------- | :------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Premature stage advance when UI queues an `AgentRun` on `Backlog`/`Plan` actions | Card jumps to `Develop` before user approves plan | Queue UI-dispatched runs with `status: "queued"` and `autoAdvance: false`; only advance on transition to `running` for implementation (`Develop`) or when `autoAdvance !== false`. |
| Duplicate `AgentRun` created by UI + agent calling `agent_start_run`             | Cluttered `OverviewTab`, split run history        | Deduplicate in `AgentService.startRunWithTransition`: reuse/promote matching `runId` or existing active (`queued`/`running`) run on `taskId`.                                      |
| Context bloat from `McpServer.instructions` or `SKILL.md`                        | Higher token usage per session                    | Keep `McpServer.instructions` concise (< 1,200 chars) and `SKILL.md` focused on the deterministic loop without duplicating full JSON schemas.                                      |
| Breaking `structuredContent` or existing `boards.json` data                      | UI regressions or migration failures              | Keep `structuredContent` schemas unchanged; default prompts apply only to new/default boards; run full test suite.                                                                 |

---

## 4. Verification Steps

1. Run `pnpm typecheck` — verify zero TypeScript errors across `tsconfig.server.json` and `tsconfig.ui.json`.
2. Run `pnpm test` — verify all existing and new unit/integration/acceptance tests pass (`tests/mcp.test.ts`, `tests/acceptance.test.ts`, `tests/template.test.ts`, etc.).
3. Run `pnpm build` — verify single-file UI (`dist/ui/index.html`) and server (`dist/server/`) compile cleanly.
4. Optionally run `pnpm run install:plugin` and smoke-test in Antigravity side pane (`OverviewTab` active runs, `Draft Plan` / `Implement` dispatch, and `McpServer` initialization).
