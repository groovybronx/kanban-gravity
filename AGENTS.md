# AGENTS.md — Kanban Gravity

## 1. Project Overview

**Kanban Gravity** (`kanban-gravity`) is an Antigravity MCP App plugin (Side Pane & Full Page) designed as an AI project companion. It combines project overview, Kanban task management, an Ideas & Notes library, contextual conversations, structured project knowledge (decisions), and agent execution tracking.

For the full product specification and technical roadmap, always consult:

- [docs/PRD.md](./docs/PRD.md) — Complete functional & technical Product Requirements Document.
- [docs/plans/README.md](./docs/plans/README.md) — Index of V1, P2, P3, stabilization, and simplification plans.

---

## 2. Repository Structure

- `src/shared/` — Shared Zod schemas, types, defaults, search/notification predicates, and template helpers (`types.ts`, `defaults.ts`, `template.ts`, `knowledgeSearch.ts`, `notifications.ts`, `activity.ts`).
- `src/server/` — Node.js MCP server (`index.ts`, `mcp.ts`), modular tool registrars (`mcp/*.ts`), SQLite persistence (`repositories/SqliteRepository.ts`, `repositories/StoreRepository.ts`), cold-start JSON→SQLite migration (`migrations/jsonToSqlite.ts`, `storageUtils.ts`), domain services (`services/*.ts`), and hardened shell action runner (`actionRunner.ts`).
- `src/ui/` — React 19 + Vite single-file UI (`App.tsx`, `hooks/*`, `components/*`, `components/card-modal/*`, `styles.css`, `theme.ts`) communicating with the host via `@modelcontextprotocol/ext-apps`.
- `plugin/` — Antigravity plugin manifest (`plugin.json`), MCP config (`mcp_config.json`), launcher (`bin/kanban-server`), assets, and workflow skill (`skills/kanban-workflow/SKILL.md`).
- `tests/` — Vitest suite (12 test files covering `SqliteRepository`, services, MCP tools, Git integration, action runner, and UI state races).
- `scripts/` — Plugin installation helper (`install-plugin.mjs`).

---

## 3. Commands & Verification

```bash
pnpm typecheck          # Type-check server (tsconfig.server.json) and UI (tsconfig.ui.json)
pnpm test               # Run Vitest unit & integration tests
pnpm build              # Build single-file UI (dist/ui/index.html) and server (dist/server/)
pnpm run install:plugin # Install built plugin into ~/.gemini/config/plugins/kanban-gravity
```

Always run `pnpm typecheck`, `pnpm test`, and `pnpm build` after making changes.

### Plan Execution & Step Sign-Off

- Every step and sub-task in active plans under `docs/plans/` must use Markdown checkboxes (`- [ ]`).
- Never mark a step complete (`- [x]`) until all its sub-tasks are implemented and its validation criteria (`pnpm typecheck`, `pnpm test`, `pnpm build`, and acceptance checks) have been executed and verified.
- Update the active plan file immediately upon completing and validating each step.

---

## 4. Coding & Architectural Invariants

1. **Strict TypeScript:**
   - `tsconfig.json` enforces `strict: true`, `noUncheckedIndexedAccess: true`, `noUnusedLocals: true`, and `noUnusedParameters: true`.
   - Zero `any`. Use Zod schemas in `src/shared/types.ts` for runtime validation at MCP and storage boundaries.
2. **Preserve Existing Functionality & Data:**
   - Keep existing MCP tool contracts (`open_kanban`, `kanban_*`) backward-compatible.
   - Never break or overwrite existing SQLite (`kanban.db`) or legacy `boards.json` data; schema upgrades (`schema_version`) and cold-start migrations must preserve data with `.bak` backups.
3. **Human-in-the-Loop & Data Retention:**
   - **Never** auto-delete ideas, notes, conversations, decisions, or activity history; prefer archiving (`archivedAt`).
   - **Never** auto-approve agent-proposed decisions (`Decision.status` must remain `proposed` until explicitly approved by the user).
   - **Never** conflate task business status (`todo` / `in_progress` / `done` / `blocked`), agent execution status (`queued` / `running` / `awaiting_review` / `approved` / `failed` / `blocked`), and instruction queue status (`queued` / `delivered` / `acknowledged` / `failed`).
4. **Security (`actionRunner.ts` & MCP):**
   - **Never** interpolate untrusted card fields (`title`, `description`, `notes`, `tags`) into shell command strings. Pass metadata only via `KANBAN_*` environment variables and avoid shell interpreters where possible.
   - Respect MCP tool visibility (`["model", "app"]` vs `["app"]`-only). Do not expose destructive or privileged host actions to the model without explicit guardrails.
5. **Antigravity Host Reality:**
   - Only rely on verified `@modelcontextprotocol/ext-apps` and Antigravity capabilities (`app.callServerTool`, `app.updateModelContext`, `app.sendMessage`, `com.google.antigravity/toggle-aux-pane`). Never simulate capabilities that do not exist (such as reading internal Antigravity chats or waking agents at will).
6. **Language Policy:**
   - All code, comments, identifiers, documentation, and commit messages must be in **English**.
