# AGENTS.md — Kanban Gravity

## 1. Project Overview

**Kanban Gravity** (`kanban-gravity`, v1.0.0 / User Guide V2.0.0) is an Antigravity MCP App plugin (Side Pane & Full Page) designed as an AI project companion. It combines project overview, Kanban task management, an Ideas & Notes library, contextual conversations, structured project knowledge (decisions), Git workspace integration, and agent execution tracking.

For product, architecture, and usage documentation, consult:

- [README.md](./README.md) — Current V2 overview, architecture, tool summary, and setup.
- [docs/USER_GUIDE.md](./docs/USER_GUIDE.md) — Complete V2.0.0 user & operator guide.
- [docs/PRD.md](./docs/PRD.md) — Product Requirements Document (product vision & HITL rules remain valid; Section 7 reflects pre-SQLite V1 design).
- [docs/plans/README.md](./docs/plans/README.md) — Index of Plans 1–13 (through reliability & release hardening).
- [CHANGELOG.md](./CHANGELOG.md) — Release and Plan 1–13 change history.
- [docs/archives/](./docs/archives/) — Historical V1 stabilization reports and V2 changelog.

---

## 2. Repository Structure

- `src/shared/` — Shared browser+Node modules: Zod schemas & limits (`types.ts`), `AgentRun` state machine (`agentRunState.ts`), column role/order helpers (`defaults.ts`), weighted knowledge search & decision lineage (`knowledgeSearch.ts`), attention/badge predicates (`notifications.ts`), activity filtering (`activity.ts`), and prompt templating (`template.ts`).
- `src/server/` — Node.js MCP server (`index.ts`, `mcp.ts`), LLM text formatters (`formatters.ts`), board presets/seeding (`seedDefaults.ts`), hardened shell runner (`actionRunner.ts`), storage/backup helpers (`storageUtils.ts`), modular tool registrars (`mcp/*.ts`, split between `["model", "app"]` and `["app"]`-only visibility), SQLite persistence (`repositories/SqliteRepository.ts`, `repositories/StoreRepository.ts`), cold-start JSON→SQLite migration (`migrations/jsonToSqlite.ts`), and domain services (`services/*.ts`: `Activity`, `Board`, `Card`, `Conversation`, `Knowledge`, `Agent`, `Git`, `cardDomainHelpers`, `taskStageTransition`).
- `src/ui/` — React 19 + Vite single-file UI (`App.tsx`, `main.tsx`, `theme.ts`, `styles.css`, `hooks/*`, `components/*`, `components/card-modal/*`) communicating via `@modelcontextprotocol/ext-apps`. Organized into primary tabs (`Overview`, `Board` [Lanes/List], `Ideas & Notes`, `Conversations`), secondary header views (`Actions`, `Activity`), and global modals (`CardModal`, `BoardModals`, `GlobalSearchModal`).
- `plugin/` — Antigravity plugin manifest (`plugin.json`), MCP config (`mcp_config.json`), Node `>= 22.13.0` launcher (`bin/kanban-server`), assets, and workflow skill (`skills/kanban-workflow/SKILL.md`).
- `tests/` — Vitest suite (`*.test.ts` covering SQLite/FTS5/migrations, services, `AgentRun` state machine & concurrency, instruction delivery/backoff, pipeline roles, MCP tools, Git integration, `actionRunner`, UI reliability/accessibility/races, launcher, and E2E release integration).
- `scripts/` — Plugin installation helper (`install-plugin.mjs`).

---

## 3. Commands & Verification

**Runtime Requirement:** Node.js `>= 22.13.0` (required for built-in `node:sqlite`, enforced by `package.json` and `plugin/bin/kanban-server`).

```bash
pnpm typecheck          # Type-check server (tsconfig.server.json) and UI (tsconfig.ui.json)
pnpm test               # Run Vitest unit & integration tests
pnpm build              # Build single-file UI (dist/ui/index.html) and server (dist/server/)
pnpm run install:plugin # Install built plugin into ~/.gemini/config/plugins/kanban-gravity
```

Always run `pnpm typecheck` before making changes and `pnpm test` before finalizing changes.

### Plan Execution & Step Sign-Off

- Every step and sub-task in active plans under `docs/plans/` must use Markdown checkboxes (`- [ ]`).
- Never mark a step complete (`- [x]`) until all its sub-tasks are implemented and its validation criteria (`pnpm typecheck`, `pnpm test`, `pnpm build`, and acceptance checks) have been executed and verified.
- Update the active plan file immediately upon completing and validating each step.

---

## 4. Coding & Architectural Invariants

1. **Strict TypeScript & Zod:**
   - `tsconfig.json` enforces `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noUnusedLocals: true`, and `noUnusedParameters: true`.
   - Zero `any`. Use Zod schemas in `src/shared/types.ts` for runtime validation at MCP and storage boundaries.
2. **SQLite Persistence, Migrations & Search (`schema_version = 5`):**
   - Runtime storage is SQLite-only (`kanban.db` with `WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `BEGIN IMMEDIATE`, and in-process `enqueue()` serialization).
   - Keep existing MCP tool contracts (`open_kanban`, `kanban_*`) backward-compatible.
   - Never break or overwrite existing `kanban.db` or legacy `boards.json` data; schema upgrades and cold-start migrations (`migrations/jsonToSqlite.ts`) must preserve data with `.bak` backups and archive `boards.json` only after `COMMIT`.
   - `fts_entries` FTS5 index is maintained programmatically on writes (no SQL triggers) and via `rebuildFtsIndex()`; runtime search (`card_search`, `knowledge_search`, `GlobalSearchModal`) uses shared `searchBoardKnowledge` in `src/shared/knowledgeSearch.ts`.
   - Startup crash recovery (`SENDING_RECOVERY_LEASE_MS = 5m`) marks stale `sending` instructions as `delivery_unknown` and orphaned `queued`/`running` `AgentRun`s as `blocked`.
3. **State Machines, Concurrency & Pipeline Roles:**
   - **Never** conflate task business status (`TaskStatus`: `todo | preparing | in_progress | review | done`, with `Card.blocked` as a separate boolean), agent execution status (`AgentRunStatus`: `queued | running | awaiting_review | approved | failed | blocked`), and instruction queue status (`PendingInstructionStatus`: `queued | sending | delivered | delivery_unknown | acknowledged | failed`).
   - `src/shared/agentRunState.ts` is the single source of truth for `AgentRun` transitions. At most one active run (`queued | running | blocked`) per `(board_id, task_id)` is enforced by `AgentService` and SQLite partial unique index `idx_agent_runs_one_active_per_task`.
   - **Never** auto-resend `delivery_unknown` instructions; resending requires explicit user confirmation.
   - `Column.role` (`backlog | active | review | done`) takes priority over column ID/title heuristics in `taskStageTransition.ts`; never auto-transition to `done` without explicit `allowDone`.
4. **Human-in-the-Loop & Data Retention:**
   - **Never** auto-delete ideas, notes, conversations, decisions, or activity history; prefer archiving (`archivedAt`).
   - **Never** auto-approve agent-proposed decisions (`Decision.status` remains `proposed` until human approval via `["app"]`-only `knowledge_approve_decision`).
   - `AgentRun` approval (`awaiting_review -> approved`) is human-only (`["app"]`-only `agent_approve_run`).
5. **Security (`actionRunner.ts`, `GitService.ts` & MCP):**
   - **Never** interpolate untrusted card fields (`title`, `description`, `notes`, `tags`) into shell command strings. Pass metadata only via `KANBAN_*` environment variables; `actionRunner.ts` filters env via `SAFE_ENV_KEYS`, caps output at `64 KiB`, and kills process groups on timeout.
   - `GitService.ts` invokes `execFile("git", ...)` without a shell, with option-injection/fsmonitor guards and `assertWorkspaceUnchanged`.
   - Respect MCP tool visibility (`["model", "app"]` vs `["app"]`-only). Do not expose destructive or privileged host actions to the model without explicit guardrails. Note `kanban_pick_workspace` (`["app"]`-only) uses macOS `osascript` and errors cleanly on non-macOS.
6. **UI Reliability & Antigravity Host Reality:**
   - Route UI mutations and refreshes through `useMcpHost` (`runGuardedBoardMutation` stale-board guard), `useBoardSync` (`runGuardedFocusRefresh`, `runGuardedBoardSelection`), and `useGitStatus` sequence guards. Use `ModalShell` (focus trap, scroll lock, topmost `Escape`), `ConfirmButton` (async double-click lock), and `CardDraftState` dirty-field merging.
   - Only rely on verified `@modelcontextprotocol/ext-apps` and Antigravity capabilities (`app.callServerTool`, `app.updateModelContext`, `app.sendMessage`, `ui/message` with `target: "new"`, `com.google.antigravity/toggle-aux-pane`, plus clipboard fallback when `capabilities.canMessage` is absent in global view). Never simulate capabilities that do not exist.
7. **Language Policy:**
   - All code, comments, identifiers, documentation, and commit messages must be in **English**.
