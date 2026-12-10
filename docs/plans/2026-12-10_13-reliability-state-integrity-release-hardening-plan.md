# Plan 13 — Reliability, State Integrity & Release Hardening

> **Goal:** Strengthen operational reliability, state integrity, concurrency safety, UI robustness, and release readiness of Kanban Gravity on top of the consolidated Plan 12 architecture (`208874e`).
> **Core Principle:** Data integrity and explicit human control take precedence over automation. On uncertainty, preserve information, expose the uncertain state, and require explicit human action.
> **Tracking Rule:** Every step and sub-task below must be checked off (`[x]`) and verified (`pnpm typecheck`, `pnpm test`, `pnpm build`, plus batch-specific tests) only after implementation and verification.

---

## 1. Initial Audit Baseline (`HEAD` = `208874e`)

Baseline checks on `208874e`:

- `pnpm typecheck`: PASS
- `pnpm test`: PASS (`12` test files, `93/93` tests)
- `pnpm build`: PASS (`dist/ui/index.html` + `dist/server/`)

| Area                         | Status on `208874e`    | Verified Evidence                                                                                                                                                                                                                                                                      |
| ---------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Node.js compatibility**    | Present                | `package.json` lacks `engines.node`; `plugin/bin/kanban-server` does not check Node version (`node:sqlite` requires `>=22.13.0`); `README.md` still says `Node.js (v20+ recommended)`.                                                                                                 |
| **Instruction delivery**     | Present                | `PendingInstructionStatusSchema` only has `queued \| delivered \| acknowledged \| failed`; `attemptInstructionDelivery` in `useConversationsAndKnowledge.ts` returns `"failed"` or calls `instruction_fail` when persistence fails after `app.sendMessage`, risking duplicate retries. |
| **AgentRun transitions**     | Present (partial)      | `updateRun` blocks `approved` (`FORBIDDEN_TRANSITION`) and terminal states, but `completeRunWithTransition` allows `queued -> awaiting_review`, transitions are not centralized, and `updateRun` does not check whether the target task is archived/missing.                           |
| **AgentRun deduplication**   | Present                | Without `runId`, `startRunWithTransition` only looks for `status === "queued"` (ignoring `running`), and `agent_runs` lacks a DB-level uniqueness constraint for active runs per task.                                                                                                 |
| **Pipeline role resolution** | Present                | `resolveTargetColumn` in `taskStageTransition.ts` prioritizes exact `col.id` and `STAGE_COLUMN_ALIASES` before explicit `Column.role`.                                                                                                                                                 |
| **FTS5 search**              | Present (disconnected) | `fts_entries` and `searchFts()` exist in `SqliteRepository.ts` and are unit-tested, but `KnowledgeService` only calls in-memory `searchBoardKnowledge()`.                                                                                                                              |
| **Modal accessibility**      | Present (partial)      | `ModalShell.tsx` has `role="dialog"`, `aria-modal="true"`, and topmost `Escape` handling, but lacks initial focus, focus trap (`Tab`), focus restoration on close, and body scroll lock.                                                                                               |
| **UI double submission**     | Present (partial)      | `useMcpHost.ts` already guards against stale board switches via `viewGenerationRef` / `expectedBoardId`; however `ConfirmButton.tsx` resets `confirming` immediately without an in-flight async lock, and `InstructionRetryActions.tsx` lacks per-instruction in-flight protection.    |
| **SQLite documentation**     | Present (partial)      | `README.md` briefly mentions `kanban.db`, WAL, FTS5, and `.bak`, but `USER_GUIDE.md` lacks operational details (location, backup/restore, recovery, migrations).                                                                                                                       |

---

## 2. Implementation Plan (Ordered Batches)

### Batch 1 — Node.js Runtime Compatibility (P1)

- [x] **1.1 Define minimum Node.js version in `package.json`**:
  - Verify `node:sqlite` (`DatabaseSync` without experimental flags) and dependency requirements (`>=22.13.0`).
  - Add `"engines": { "node": ">=22.13.0" }` to `package.json`.
- [x] **1.2 Harden `plugin/bin/kanban-server` launcher**:
  - Parse detected Node.js version (`major.minor.patch`) cleanly across macOS, Linux, and Windows/Git Bash environments, preserving spaces in `NODE_BIN` / `SERVER_ENTRY`.
  - Reject incompatible Node.js runtimes before launching `dist/server/index.js`, printing detected version, minimum required version (`22.13.0`), and remediation guidance to `stderr`.
  - Add automated tests for version check logic (below minimum, compatible minimum, higher version, paths with spaces).
- [x] **1.3 Sync runtime documentation**:
  - Update `README.md`, `docs/USER_GUIDE.md`, and plugin docs to state Node.js `>=22.13.0` consistently and remove contradictory Node 20 references.
- [x] **Batch 1 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Batch 2 — AgentRun State Machine Integrity & Semantics (P1 — Critical)

- [x] **2.1 Define AgentRun active-state semantics (Single Source of Truth)** _(Addendum A)_:
  - Formally define the business meaning of every `AgentRunStatus` (`queued`, `running`, `blocked`, `awaiting_review`, `approved`, `failed`), clarifying `blocked` (suspended awaiting human/external unblocking vs executing vs terminal, resumability, and whether it blocks new runs).
  - Export a single source of truth in `src/shared/` for: active statuses, resumable statuses, terminal statuses, and statuses requiring human intervention.
  - Align `isActiveAgentRun`, `AgentService`, SQLite repository constraints, UI badges, and notifications to this exact definition.
- [x] **2.2 Centralize AgentRun transition validation**:
  - Define an explicit, single-source-of-truth transition matrix for `AgentRunStatus` in `src/server/services/AgentService.ts` (or a dedicated helper module).
  - Route `startRunWithTransition`, `updateRun`, `completeRunWithTransition`, `approveRun`, and `rejectRun` through the centralized validator.
  - Ensure `queued -> awaiting_review` is rejected, `agent_update_run` cannot set `approved`, and failed transitions leave persisted state completely untouched.
- [x] **2.3 Enforce task consistency, auditability & structured logging** _(Addendum F, G)_:
  - Verify `run.taskId` matches an existing, non-archived task card across `startRunWithTransition`, `updateRun`, `completeRunWithTransition`, and `approveRun`.
  - Prevent archived or missing tasks from receiving new runs or progressing columns.
  - Record auditable `ActivityEvent` entries (who, when, what) for creation, start, completion, blocking, resumption, human approval/rejection, and log invalid transition attempts cleanly without exposing sensitive project content.
- [x] **2.4 Tests**:
  - Add unit & integration tests covering: `queued -> awaiting_review` rejected, `running -> awaiting_review` accepted, `running -> failed` accepted, `awaiting_review -> approved` only via human `approveRun`, re-approving an approved run rejected, refused transitions leave data unchanged, cross-task `runId` rejected, archived task rejected, and `blocked` semantics consistency.
- [x] **Batch 2 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Batch 3 — AgentRun Deduplication, Safe Migration & Concurrency (P1 — Critical)

- [x] **3.1 Enforce single active AgentRun per task**:
  - Update `startRunWithTransition` so calls without `runId` check for any existing active run (matching the single-source-of-truth active statuses from 2.1) on the task instead of only `queued`.
  - Validate `runId` ownership (`byId.taskId === task.id`) and return clear conflict/reuse semantics when an active run already exists, without creating duplicates or overwriting prior run history.
- [x] **3.2 Safe SQLite migration & DB-level uniqueness** _(Addendum E)_:
  - Before creating the partial unique index, inspect `agent_runs` for existing duplicate active runs per `(board_id, task_id)` and produce a structured diagnostic report.
  - Preserve all historical `AgentRun` records (never silently delete rows); apply a deterministic, non-destructive conflict-resolution policy—or abort migration with an actionable diagnostic if conflicts cannot be resolved safely.
  - Apply the versioned SQLite migration (`schema_version`) atomically inside a transaction (`BEGIN IMMEDIATE`), creating the partial unique index matching the active-run semantics, and verify foreign keys (`PRAGMA foreign_key_check`) and DB integrity (`PRAGMA integrity_check`) afterward.
- [x] **3.3 Strong concurrency, crash-recovery & observability tests** _(Addendum D, G)_:
  - Test sequential calls without `runId`, concurrent `Promise.all` calls without `runId`, separate SQLite connections / separate `SqliteRepository` instances, multi-process/connection contention, transaction conflicts, direct SQLite unique-index violations, interrupted writes, and restart after partial operations.
  - Verify structured error logging for SQLite failures, transaction conflicts, and concurrency conflicts.
- [x] **Batch 3 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Batch 4 — Instruction Delivery Lifecycle & Crash Recovery (P1 — Critical)

- [x] **4.1 Verify host API & model `sending` + `delivery_unknown` lifecycle** _(Addendum B)_:
  - Verify the actual Antigravity `app.sendMessage()` / `app.updateModelContext()` contract and document the boundary between host acceptance (`delivered`) and agent receipt/processing (`acknowledged`).
  - Add `"sending"` and `"delivery_unknown"` to `PendingInstructionStatusSchema` in `src/shared/types.ts` and update `isPendingInstruction` / notification helpers in `src/shared/notifications.ts`.
  - Implement server methods (`markSending`, `markDelivered`, `markDeliveryUnknown`, `failInstruction`) in `ConversationService.ts` (and corresponding MCP tools) with full `ActivityEvent` auditability (attempts, uncertain delivery, explicit human resend, recovery) and structured error logging.
- [x] **4.2 Harden UI delivery & retry flow (`useConversationsAndKnowledge.ts`)**:
  - Transition instruction to `sending` **before** calling `app.sendMessage()`.
  - Distinguish pre-send failures (before `app.sendMessage` or `sendRes.isError === true` -> `instruction_fail` -> `failed`) from post-send persistence failures (after `app.sendMessage` succeeds but `instruction_mark_delivered` fails or throws -> `instruction_mark_delivery_unknown` -> `delivery_unknown`).
  - Prevent concurrent/double-click retries per `instructionId` using an in-flight guard, and block automatic retries on `sending`, `delivery_unknown`, `delivered`, or `acknowledged` instructions.
- [x] **4.3 Startup Crash Recovery** _(Addendum C, F, G)_:
  - Implement an idempotent startup recovery pass in `SqliteRepository` / server startup that inspects:
    - instructions left in `sending` (transition to `delivery_unknown` with recovery diagnostic, never auto-resend);
    - `AgentRun`s left in transitional states or inconsistent task/run relationships (preserve previous state/history, expose explicit recovery/blocked state requiring human intervention rather than auto-restarting);
    - incomplete DB operations / integrity checks.
  - Record auditable recovery events and structured logs; verify running recovery multiple times is idempotent.
- [x] **4.4 Harden UI presentation (`InstructionRetryActions.tsx` & conversation views)**:
  - Clearly distinguish `sending`, `failed`, and `delivery_unknown`.
  - Disable automatic retry for `sending` and `delivery_unknown`; provide explicit human actions (`Mark acknowledged` / `Resend anyway` with explicit duplicate warning & confirmation).
  - Preserve full attempt history (`retryCount`, `lastAttemptAt`, `error`, `ActivityEvent`).
- [x] **4.5 Tests**:
  - Test `queued -> sending -> delivered -> acknowledged`, `sending -> failed`, `sending -> delivery_unknown`, double-click / concurrent retry guard, retry blocked on `sending`/`delivery_unknown`/`delivered`/`acknowledged`, explicit human resend after `delivery_unknown`, and idempotent startup crash recovery.
- [x] **Batch 4 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Batch 5 — Pipeline Role Resolution & Integrity (P2)

- [x] **5.1 Prioritize explicit `Column.role` in `taskStageTransition.ts`**:
  - Refactor `resolveTargetColumn` so explicit `col.role === targetRole` takes precedence over `col.id` / `STAGE_COLUMN_ALIASES` matching.
  - Use `STAGE_COLUMN_ALIASES` and `col.id`/`col.title` only as fallback for legacy columns without an explicit `role`, or when resolving within columns whose explicit `role` does not contradict the target role.
  - Handle ambiguous/missing target columns cleanly (`missing_column`) without silently advancing to an unintended stage.
- [x] **5.2 Tests**:
  - Test `{ id: "test", role: "active" }` and `{ id: "qa", role: "review" }`, legacy columns without `role`, custom columns with explicit `role`, multiple columns sharing a role, deleted target column, Simple preset, Advanced preset, and migrated legacy boards.
- [x] **Batch 5 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Batch 6 — SQLite Search & Performance (P2)

- [x] **6.1 Decide and document FTS5 vs in-memory search**:
  - Evaluate `SqliteRepository.searchFts` vs `KnowledgeService` / `searchBoardKnowledge` (which handles tags, categories, project context, and decision approval filtering).
  - Either wire `searchFts` cleanly where appropriate without regressing tag/category/approval filtering, OR document why in-memory `searchBoardKnowledge` is retained for board-scoped knowledge and ensure `fts_entries` stays strictly consistent (or is cleanly scoped/rebuilt) on insert/update/delete/archive/restore/migration.
- [x] **6.2 Verify FTS5 consistency & SQLite performance bounds**:
  - Ensure deleted/archived/updated entities never return stale FTS5 hits, and verify `board_id` isolation (no cross-board leakage).
  - Add lightweight benchmark/timing assertions or measurements for read/write operations at realistic board sizes.
- [x] **6.3 Tests**:
  - Test FTS5 search for cards and decisions, updates to indexed content, deletions, board isolation, and index rebuild/migration.
- [x] **Batch 6 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Batch 7 — UI Reliability & Accessibility (P2)

- [x] **7.1 Harden `ModalShell.tsx`**:
  - Add initial focus management on open, `Tab`/`Shift+Tab` focus trapping within the topmost dialog, focus restoration to the previously focused element on close, and body scroll locking while modals are open.
  - Ensure nested modals only allow interaction and `Escape` closing on the topmost modal.
- [x] **7.2 Harden `ConfirmButton.tsx` & mutation hooks**:
  - Track async `pending` state inside `ConfirmButton` so double-clicks are prevented, buttons are disabled while `onConfirm` runs, and errors keep/restore usable state instead of faking success.
  - Verify mutation hooks (`useMcpHost.ts`, `useBoardSync.ts`, `useCardActions.ts`) ignore stale board responses and surface errors clearly.
- [x] **7.3 Tests**:
  - Add UI tests covering `ModalShell` focus/Escape/nested behavior, `ConfirmButton` async double-click protection & error recovery, and stale-board mutation race protection.
- [x] **Batch 7 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Batch 8 — Documentation & Operational Consistency (P2)

- [x] **8.1 Update `README.md`, `docs/USER_GUIDE.md`, and `CHANGELOG.md`**:
  - Document Node.js `>=22.13.0`, installation, startup error handling, `kanban.db` location, WAL mode, versioned migrations, backup/restore, JSON cold-start migration, crash recovery, `AgentRun` lifecycle & deduplication, `PendingInstruction` lifecycle including `delivery_unknown`, and pipeline role resolution.
  - Verify version consistency (`1.0.0`) across `package.json`, `plugin/plugin.json`, `README.md`, `CHANGELOG.md`, and `USER_GUIDE.md`.
- [x] **Batch 8 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Batch 9 — Integration Tests & Release Validation (P1)

- [ ] **9.1 End-to-end integration test scenarios (A–F)**:
  - Scenario A: Full `AgentRun` lifecycle (create task -> start -> dedup -> complete -> `awaiting_review` -> reject agent approval -> human approve -> pipeline advance -> history).
  - Scenario B: Concurrent `AgentRun` start calls + server/repo reload persistence.
  - Scenario C: Instruction delivery lifecycle including `delivery_unknown` on post-send persistence failure and explicit human recovery.
  - Scenario D: Pipeline Simple, Advanced, and custom with conflicting IDs/explicit roles.
  - Scenario E: Full SQLite persistence across server restart (boards, cards, conversations, knowledge, runs, instructions).
  - Scenario F: UI modal keyboard navigation, `ConfirmButton` double-click prevention, and board-switch race handling.
- [ ] **9.2 Final Acceptance & Release Validation** _(Addendum H)_:
  - Verify all 8 final acceptance guarantees: (1) no unintended duplicate active `AgentRun`s, (2) no illegal `AgentRun` transitions, (3) no automatic resend of uncertain instructions, (4) no silent loss of instructions or historical records, (5) idempotent recovery after server restart, (6) safe SQLite migration with legacy data, (7) strict human approval boundaries, (8) consistent UI, MCP, service, and DB states.
  - Explicitly distinguish guarantees provided by Antigravity host APIs vs internal Kanban Gravity guarantees (never claim exactly-once delivery or confirmed agent receipt unless provided by the underlying protocol).
  - Run `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm run install:plugin` (verify clean package contents).
  - Produce final audit, modification, test, security/reliability, and release-readiness summary.
