# States, Transitions & Custom-Column Resolution

Ground-truth mechanics from `src/server/services/taskStageTransition.ts`, `src/shared/defaults.ts`, `src/shared/agentRunState.ts`, and `src/server/services/KnowledgeService.ts`.

---

## 1. Custom Columns, `Column.role` & Stage Resolution

Boards can use any custom column layout (the `simple` 4-column and `advanced` 7-column layouts are only **default presets** when creating a board). Never hardcode column IDs or titles.

### `Column.role` Semantics

Every column resolves to one of four semantic roles (`backlog | active | review | done`):

- **`backlog`:** Unstarted intake (`taskStatus: "todo"`).
- **`active`:** In-flight preparation or implementation (`taskStatus: "preparing"` for planning/preparing columns, `"in_progress"` otherwise).
- **`review`:** Verification, QA, UAT, or release prep (`taskStatus: "review"`).
- **`done`:** Terminal completion (`taskStatus: "done"`).

### How `taskStageTransition.ts` Resolves Automated Moves

1. **`resolveTargetColumn` (`agent_start_run` -> `"active"`, `agent_complete_run` -> `"review"`):**
   - Excludes every terminal column (`inferColumnRole(col) === "done"`).
   - Prioritizes columns with an explicit `col.role` matching the target role over untyped legacy columns, then matches by ID/alias (`develop` / `test`) or falls back to the first matching column.
   - When targeting `active`, any planning/preparation column (`id` or `title` normalizing to `plan`) is excluded from fallback selection—so a board whose only `active` column is `Plan` returns `missing_column` unless another `active` execution column exists.
   - When a board has multiple `review` columns and none matches the `test` aliases, `resolveTargetColumn` picks the first `review` column by `order`; if the task is already in a later `review` column, `advanceTaskStageInBoard` returns `already_at_or_beyond_target` (use `project_get_overview` + `kanban_move_card` when moving across custom review columns).
2. **Forward-only invariant (`advanceTaskStageInBoard`):**
   - Only moves a task if `targetColumn.order > currentColumn.order`; otherwise returns `moved: false, skippedReason: "already_at_or_beyond_target"`.
   - Never moves a blocked task (`skippedReason: "task_blocked"`).
   - Respects `autoAdvance: false` (`skippedReason: "opted_out"`).
   - `agent_complete_run` skips stage advancement if `status === "failed"` (`skippedReason: "run_failed"`) or another `queued`/`running` run exists on the same task (`skippedReason: "concurrent_active_run"`).
3. **Sequential +1 step on human approval (`advanceTaskToNextStageInBoard`):**
   - Triggered only by human `agent_approve_run` (`actor: "user"`, `allowDone: true`), moving the task to `column.order + 1`.
4. **Soft WIP limits (`1..99` or `null`):**
   - Moving into a column over its `wipLimit` succeeds and returns `wipWarning` instead of failing.

---

## 2. Card Types & Execution Eligibility

| Card `type` | Lifecycle Statuses                                                 | Eligible for `AgentRun` / `git_link_card`? | Included in `project_get_context`?                  |
| :---------- | :----------------------------------------------------------------- | :----------------------------------------- | :-------------------------------------------------- |
| `idea`      | `inbox` -> `exploring` -> `planned` -> `converted` (or `archived`) | No (`INVALID_CARD_TYPE`)                   | Only if linked to `activeTask`                      |
| `note`      | `active` (or `archived`)                                           | No (`INVALID_CARD_TYPE`)                   | Yes, if `pinned: true` or `favorite: true` (top 10) |
| `task`      | `todo` -> `preparing` -> `in_progress` -> `review` -> `done`       | **Yes, if `archivedAt === null`**          | Yes (as `activeTask` or `linkedCards`)              |

`findActiveTaskOrThrow` requires `card.type === "task"` and `card.archivedAt === null` (`INVALID_STATE` if archived; restore with `kanban_update_card({ cardId, restore: true })`).

---

## 3. `AgentRunStatus` State Machine & Concurrency

- **States:** `queued | running | blocked | awaiting_review | approved | failed`
- **Single-active-run index (`idx_agent_runs_one_active_per_task`):** SQLite enforces at most one `queued | running | blocked` run per `(board_id, task_id)`:
  - `agent_start_run` without `runId` while a `running` run exists returns `{ alreadyActive: true }` without overwriting metadata.
  - If a `queued` run exists, `agent_start_run` promotes it to `running`.
  - If a `blocked` run exists, `agent_start_run` throws `INVALID_STATE` until unblocked.
  - `awaiting_review` does not block starting a new run, but prefer resolving/reviewing it first.
- **Allowed transitions:**
  - `queued` -> `running` (`agent_start_run`), `blocked` (`agent_report_blocker` / `agent_update_run`), `failed` (`agent_complete_run` with error/summary). `queued` cannot transition directly to `awaiting_review`.
  - `running` -> `awaiting_review` (`agent_complete_run`), `blocked` (`agent_report_blocker` / `agent_update_run`), `failed` (`agent_complete_run`).
  - `blocked` -> `queued` (automatically when `kanban_update_card({ cardId, blocked: false })` is called), `running` (`agent_update_run`), `failed` (`agent_complete_run`).
  - `awaiting_review` -> `approved` (**Human `["app"]`-only** `agent_approve_run`), `failed` (`agent_complete_run`).
- **Startup crash recovery:** Orphaned `queued`/`running` runs are marked `blocked` on server restart.

---

## 4. `PendingInstructionStatus` State Machine

- **States:** `queued | sending | delivered | delivery_unknown | acknowledged | failed`
- **`queued`:** Stored in SQLite; does not wake an inactive agent.
- **`sending` / `delivered`:** Managed by `["app"]`-only UI transport; `delivered` means the host bridge accepted dispatch, not that the agent executed it.
- **`failed`:** Known transport error (UI retries with exponential backoff `30s..15m`).
- **`delivery_unknown`:** Ambiguous dispatch or `sending` lease expired after **5 minutes** (`SENDING_RECOVERY_LEASE_MS = 300,000` ms). Never auto-resent; excluded from `instruction_get_pending` and `project_get_context`.
- **`acknowledged`:** Agent confirmed receipt via `instruction_acknowledge`.

---

## 5. `project_get_context` Packing & Git Verification

- **Context assembly (`KnowledgeService.ts`):** Always includes `project`, `activeTask`, and matching `pendingInstructions` (`queued`, `failed`, `delivered`), then greedily packs within `tokenBudget`: `linkedCards` (+20 boost), `pinnedNotes` (top 10), `approvedDecisions` (top 15, never `proposed`/`rejected`/`superseded`), `activeAgentRuns`, `recentMessages` (up to 12), and `recentActivity` (top 15), setting `truncated: true` if any item is omitted.
- **Git observed vs. agent-reported:** `git_get_status`, `git_link_card` (`commitShas` verified via `git rev-parse --verify --end-of-options <sha>^{commit}` + `git log -1`, `linkCurrentBranch`, `linkModifiedFiles`), and `AgentService.resolveGitHead` are **Git-observed**. Explicit `branch`/`files` strings or `touchedFiles` passed to `AgentRun` tools are **agent-reported** (format/length checked only).
