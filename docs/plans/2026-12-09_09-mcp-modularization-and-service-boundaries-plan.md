# Plan 2 — MCP Modularization & Service Boundaries

> **Goal:** Break up the 1,710-line `src/server/mcp.ts` monolith, route all MCP tools consistently through domain services, establish clear aggregate ownership between `Card` and `AgentRun`, decompose `GitService.linkGitToCard`, and fix `O(N²)` context building.
> **Tracking Rule:** Every step and sub-task below must be checked off (`[x]`) and verified (`pnpm typecheck`, `pnpm test`, `pnpm build`) before marking complete.

---

## 1. Context & Motivation

- `src/server/mcp.ts` (`createKanbanMcpServer`, 1,572 lines) registers 39 tools and 1 resource inline with 39 identical `try/catch` blocks, inconsistent result helpers (`okViewResult` vs `okJsonResult` vs raw returns), and 12 tools bypassing services to call `store.*` directly.
- `kanban_create_card` and `kanban_update_card` perform a write via `CardService` and then issue a redundant second `repo.read()` via `store.getViewPayload()`.
- `Card` and `AgentRun` ownership is tangled across `AgentService.ts` (838 lines), `CardService.ts` (548 lines), `GitService.ts` (1,049 lines), and `store.ts`:
  - All three mutate `card.blocked` / `card.linkedFiles` / `board.agentRuns` directly with diverging validation rules (e.g., `AgentService` trims `linkedFiles` silently while `GitService` rejects untrimmed paths).
  - `GitService.linkGitToCard` (`L650–1048`) is a 398-line monolithic function, and `validateWorkspace` + `readRepoStatus` spawn 5–6 `git` subprocesses per call.
- `KnowledgeService.buildContext` (`L328–579`) calls `JSON.stringify(bundle)` after pushing **every single candidate item** (`O(N²)`).

### Out of Scope

- Changing the MCP tool names, public arguments, or response shapes (all existing tool contracts in `AGENTS.md` remain backward-compatible).
- Refactoring `SqliteRepository` internals (covered in Plan 4).

---

## 2. Implementation Plan

### Step 1 — Modularize `src/server/mcp.ts` into Domain Registrars

- [ ] Create `src/server/mcp/` directory with a shared tool-registration helper (`src/server/mcp/registerTool.ts`):
  - Wrap `server.registerAppTool` with unified `try/catch` → `formatErrorResult(err)` handling so individual handlers never repeat error boilerplate.
  - Standardize `okViewResult` and `okJsonResult` (eliminating raw `{ content, structuredContent }` returns in `kanban_list_boards` and `kanban_run_shell_action`).
- [ ] Split tool registrations out of `src/server/mcp.ts` into focused modules:
  - `src/server/mcp/boardTools.ts` (`open_kanban`, `kanban_list_boards`, `kanban_get_board`, `kanban_create_board`, `kanban_update_board`, `kanban_delete_board`, `kanban_save_columns`, `project_get_overview`)
  - `src/server/mcp/cardTools.ts` (`kanban_create_card`, `kanban_move_card`, `kanban_update_card`, `kanban_delete_card`, `card_*`, `kanban_record_action_run`, `kanban_run_shell_action`)
  - `src/server/mcp/conversationTools.ts` (`conversation_*`, `instruction_*`)
  - `src/server/mcp/knowledgeTools.ts` (`knowledge_*`)
  - `src/server/mcp/agentTools.ts` (`agent_*`)
  - `src/server/mcp/gitTools.ts` (`git_*`)
- [ ] Extract duplicated `stageTransition` message builder (`agent_start_run` L1447–1460 & `agent_complete_run` L1533–1546) into `src/server/formatters.ts`.

### Step 2 — Route All MCP Tools Through Services & Eliminate Double Reads

- [ ] Move board-level operations (`createBoard`, `updateBoard`, `deleteBoard`, `saveColumns`, `getOverview`) from `store.ts` / inline `mcp.ts` (`project_get_overview` L732–817) into a dedicated `BoardService` (`src/server/services/BoardService.ts`).
- [ ] Move `moveCard`, `deleteCard`, and `recordActionRun` from `store.ts` into `CardService.ts` so **all** card mutations go through `CardService`.
- [ ] Have `CardService.createCard` / `updateCard` / `moveCard` / `deleteCard` return the updated `KanbanViewPayload` (or board snapshot) directly from their `repo.update()` transaction, removing the redundant `store.getViewPayload()` second read in `mcp.ts:353–357, 443–444`.

### Step 3 — Clarify `Card` vs `AgentRun` Ownership & Unify Validation

- [ ] **Shared `linkedFiles` & `blocked` helpers**:
  - Extract a single `sanitizeLinkedFiles(files, { mode: "trim" | "strict" })` or canonical normalization rule shared by `CardService`, `AgentService.syncTouchedFilesToCard`, and `GitService.linkGitToCard`.
  - Extract a single `setCardBlockedState(board, card, blocked, reason, actor)` helper so `AgentService`, `CardService`, and `recordActionRun` apply identical rules and emit consistent `ActivityEvent`s.
  - When `CardService.updateCard` clears `blocked: false`, delegate `AgentRun` re-queueing to a clean method on `AgentService` (or shared domain helper) instead of mutating `board.agentRuns` inline (`CardService.ts:260–272`).
- [ ] **Deduplicate `AgentService.ts`**:
  - Extract the duplicated `board.agentRuns.length > 500` eviction logic (`L374–383` and `L800–809`) into `pruneAgentRuns(board)`.
  - Share the two-phase optimistic workspace check (`repo.read()` → inspect Git → re-verify `board.workspacePath` inside `repo.update()`) between `AgentService` and `GitService`.

### Step 4 — Decompose `GitService.ts` & Optimize `KnowledgeService.buildContext`

- [ ] **`src/server/services/GitService.ts`**:
  - Break `linkGitToCard` (`L650–1048`, 398 lines) into small single-purpose helpers: `resolveCardForGitLink`, `applyBranchLink`, `applyCommitLinks`, `applyFileLinks`, and `syncLinkedAgentRuns`.
  - Reduce redundant `git` subprocess spawns in `validateWorkspace` + `readHeadContext` / `readRepoStatus` (e.g., use `rev-parse --show-toplevel` without separate `--is-inside-work-tree`, and parse branch from `status --porcelain=v2 --branch -z`).
  - Remove the speculative `executeUpdate` adapter (`L762–778`) once `StoreRepository.updateIfChanged` is standardized.
- [ ] **`src/server/services/KnowledgeService.ts`**:
  - Replace `O(N²)` `estimateTokens(bundle)` calls inside `tryPush` (`L496–506`) with incremental byte/token tracking (estimate each item once upon addition, only serializing the base envelope once).
  - Reuse `scoreWeightedFields` from `src/shared/knowledgeSearch.ts` instead of ad-hoc `scoreContextRelevance` (`L62–88`).

---

## 3. Validation Criteria

- [ ] `pnpm typecheck` passes with 0 errors.
- [ ] `pnpm test` passes all existing MCP, service, git, knowledge, and acceptance tests.
- [ ] `pnpm build` succeeds cleanly.
- [ ] `src/server/mcp.ts` is reduced to wiring/bootstrap (< 150 lines) and no `mcp/*` handler calls `store.*` directly for domain mutations.
