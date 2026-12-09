# DDD-10 / Step P2.4 — Git Integration (Read-Only Context & Branch/Commit Linking)

- **Card:** `DDD-10`
- **Board:** `ddd` (`board-07902eea`)
- **Branch:** `feat/ddd-10-p2-4-git-integration`
- **Status:** Awaiting Review
- **Date:** 2026-12-09

---

## 1. Scope & Objectives

1. **Safe Read-Only Git Wrapper (`GitService.ts`)**: Execute `git` exclusively via `execFile("git", args, { cwd, env, timeout, maxBuffer })` with no shell interpreter, sanitized environment variables, and strict scoping to `board.workspacePath`.
2. **Branch, Commit & Modified-File Linking**: Link Git branches, validated commit metadata (`GitCommitLink`), and modified working-tree files to `Task` cards and `AgentRun` records.
3. **MCP & UI Surfacing**: Expose `git_get_status` and `git_link_card` MCP tools, surface Git branch/status summary in `OverviewTab`, and display/manage linked branches and commits in `CardModal`.

---

## 2. Files to Touch

### Backend, Schemas & Persistence

- `src/shared/types.ts`
  - [x] Add `GitCommitLinkSchema` (`sha`, `shortSha`, `subject`, `author`, `committedAt`, `branch`) and `GitWorkspaceStatusSchema` (`available`, `workspacePath`, `branch`, `headSha`, `isDirty`, `ahead`, `behind`, `modifiedFiles`, `recentCommits`, `error`).
  - [x] Extend `CardSchema` with `gitBranch: z.string().trim().max(200).nullable().default(null)` and `gitCommits: z.array(GitCommitLinkSchema).max(50).default([])`.
  - [x] Extend `AgentRunSchema` with `gitBranch: z.string().trim().max(200).nullable().default(null)` and `gitCommitSha: z.string().trim().max(64).nullable().default(null)`.
  - [x] Add `"CardGitLinked"` to `ActivityEventTypeSchema`.
- `src/server/repositories/SqliteRepository.ts`
  - [x] Add `git_branch TEXT` and `git_commits_json TEXT NOT NULL DEFAULT '[]'` to the `cards` table DDL.
  - [x] Add `git_branch TEXT` and `git_commit_sha TEXT` to the `agent_runs` table DDL.
  - [x] Add idempotent `PRAGMA table_info(cards)` and `PRAGMA table_info(agent_runs)` `ALTER TABLE` migrations for existing `kanban.db` files.
  - [x] Update `readStoreFromDb` and `writeStoreToDb` to read and persist the new columns.
- `src/server/services/GitService.ts` _(new)_
  - [x] Implement `execFile("git", ...)` runner (`shell: false`, filtered `SAFE_ENV_KEYS`, explicit timeout and buffer cap, no shell interpolation).
  - [x] Validate `board.workspacePath` (exists, directory, inside git work tree) and return explicit structured `{ available: false, error }` when unavailable.
  - [x] Implement `getWorkspaceStatus(boardId, options?)` returning branch, HEAD SHA, dirty state, ahead/behind counts, modified/untracked files, and recent commits.
  - [x] Implement `linkGitToCard(input)` to attach branch, validated commits (resolved from git history by SHA), and/or modified files (`card.linkedFiles`) to a `Task` card (and optionally an `AgentRun`), deduplicating entries and logging `CardGitLinked`.
- `src/server/services/AgentService.ts`
  - [x] Accept optional `gitService?: GitService` (or optional `gitBranch` / `gitCommitSha` inputs) so `startRun` and `completeRun` capture Git branch/HEAD SHA when `board.workspacePath` is a valid Git repository, and sync branch/commit info cleanly.
- `src/server/mcp.ts`
  - [x] Instantiate `GitService` and wire it into `AgentService` and MCP tools.
  - [x] Register `git_get_status` (`visibility: ["model", "app"]`) for read-only workspace Git context.
  - [x] Register `git_link_card` (`visibility: ["model", "app"]`) for linking branches, commits, and modified files to `Task` cards / `AgentRun` records.

### Frontend

- `src/ui/hooks/useKanbanApp.ts`
  - [x] Manage `gitStatus` state and expose `refreshGitStatus` (`git_get_status`) and `linkGitToCard` (`git_link_card`) callbacks.
- `src/ui/components/OverviewTab.tsx`
  - [x] Render a Git workspace status panel (active branch, clean/dirty badge, ahead/behind, modified files count, recent commits, refresh button, and clear empty/unavailable state).
- `src/ui/components/CardModal.tsx`
  - [x] Display linked `gitBranch` and `gitCommits` on task cards, plus `gitBranch` / `gitCommitSha` on `AgentRun` items.
  - [x] Add quick controls to link the current branch, attach recent commits, and add modified working-tree files to `linkedFiles`.
- `src/ui/styles.css`
  - [x] Add styles for Git status chips, commit list rows, and CardModal Git linking controls.

### Tests & Documentation

- `tests/gitService.test.ts` _(new)_
  - [x] Test against temporary Git repositories in `os.tmpdir()` verifying safe `execFile` arg-array execution and no shell injection (e.g. `$(...)`, backticks, `;`, `&&`, `|`).
  - [x] Test missing/invalid/non-git `workspacePath` error reporting.
  - [x] Test linking branches, commits, and modified files to `Task` cards and `AgentRun` records (deduplication, bounds, `CardGitLinked` activity).
  - [x] Test SQLite migration for `cards` and `agent_runs` Git columns.
- `tests/mcp.test.ts`
  - [x] Test `git_get_status` and `git_link_card` MCP tools end-to-end.
- `docs/plans/2026-12-07_01-implementation-plan-v1-p2-p3.md` & `docs/plans/README.md`
  - [x] Check off `Step P2.4` tasks and validation once all checks pass.

---

## 3. Risks & Mitigations

- **Command Injection via Branch/Commit/Path Strings**: All `git` invocations must use `execFile("git", args)` with `shell: false`, `--end-of-options` / `--` where appropriate, and zero string concatenation into shell commands.
- **Unlinked or Non-Git Workspaces**: Boards without `workspacePath` or pointing to non-git folders must never crash `OverviewTab`, `AgentService`, or MCP tools; return `{ available: false, error }`.
- **Backward Compatibility (`boards.json` & `kanban.db`)**: All new Zod fields must provide `.nullable().default(null)` / `.default([])` and `SqliteRepository` must run idempotent `ALTER TABLE` migrations.

---

## 4. Verification Steps

- [x] Run `pnpm typecheck` with zero errors.
- [x] Run `pnpm test` with all suites passing (including `tests/gitService.test.ts` and `tests/mcp.test.ts`).
- [x] Run `pnpm build` with zero errors.
