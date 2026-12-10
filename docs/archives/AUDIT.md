# Kanban Gravity V1 — Technical Audit Report

**Date:** 2026-12-07  
**Version Audited:** `1.0.0` (baseline had `0.1.0` in `mcp.ts` and `useKanbanApp.ts`)  
**Scope:** Architecture, Data Models, Business Services, React UI, MCP Tools, JSON V2 Storage, V1→V2 Migration, Shell Security, Tests, and Documentation.

---

## Audit Summary by Domain

| Domain                                      | Initial Status | Key Findings                                                                                                                                        | Severity  | Resolution                                                                                                  |
| :------------------------------------------ | :------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- | :-------- | :---------------------------------------------------------------------------------------------------------- |
| **Card Retention (`kanban_delete_card`)**   | Failing        | Exposed to model (`["model", "app"]`), allowing permanent deletion of ideas/notes/tasks and leaving dangling `linkedCardIds`.                       | **P0**    | Restricted to `["app"]`-only in `src/server/mcp.ts`; cleaned `linkedCardIds` in `src/server/store.ts`.      |
| **Agent Run Approval Guardrail**            | Failing        | `agent_update_run` (`["model", "app"]`) accepted `status: "approved"`, bypassing human-only `agent_approve_run`.                                    | **P0**    | Restricted `agent_update_run` to `queued \| running \| blocked`; added transition guards in `AgentService`. |
| **Board & `taskStatus` Sync**               | Failing        | `KanbanStore.moveCard` did not update `taskStatus`, and `CardModal` lacked `taskStatus` / `blocked` / `blockerReason` controls.                     | **P0**    | Synchronized `taskStatus` on column move, emitted `TaskMoved`, and exposed fields in `CardModal`.           |
| **Store Capacity Limits (`.max(500)`)**     | Partial        | Unbounded `.unshift()` on `decisions` and `agentRuns` could exceed `.max(500)` and brick `writeAtomically`.                                         | **P1**    | Removed `.max(500)` from `BoardSchema.decisions`; safely capped `agentRuns` in `AgentService`.              |
| **Storage Concurrency & Atomicity**         | Partial        | Intra-process queue only; non-atomic `writeBackupIfMissing`; no `fsync` or Windows `EPERM` rename retry.                                            | **P1**    | Added inter-process lockfile (`boards.json.lock`), `flag: "wx"` V1 backup, `fsync`, and rename retries.     |
| **Agent Run Card Validation**               | Partial        | `startRun` / `reportBlocker` did not verify `card.type === "task"`, `!archivedAt`, or `run.taskId === card.id`.                                     | **P1**    | Enforced all three checks in `AgentService`.                                                                |
| **Ideas / Notes Pipeline Isolation**        | Partial        | `moveCard` allowed moving ideas/notes; overview counts included non-tasks; `card_convert` allowed non-ideas.                                        | **P1**    | Restricted `moveCard` and `card_convert` by type/archive state; filtered pipeline counts to active tasks.   |
| **Instructions & Knowledge State Machines** | Partial        | Instructions could regress from `acknowledged`; decisions could be approved/superseded from invalid states; `delivered` missing in `buildContext`.  | **P1**    | Added state-transition guards, idempotent ack, `taskId` validation, and `delivered` in `buildContext`.      |
| **Read-Only Board Inspection**              | Partial        | `open_kanban` and `kanban_get_board` mutated `activeBoardId` on disk when passed a `boardId`.                                                       | **P1**    | Made `getViewPayload` strictly read-only.                                                                   |
| **UI ↔ MCP Sync (`ontoolresult`)**          | Failing        | External V1 tool payloads triggered `"Unexpected board payload"` error banner instead of refreshing.                                                | **P1**    | Updated `ontoolresult` in `useKanbanApp.ts` to refresh the board on non-view payloads.                      |
| **UI Styling & Ergonomics**                 | Partial        | Undefined CSS variables in `ConversationsTab`, broken modal flex scroll, board-switch state leaks, missing `Restore`/`ideaStatus`/`Retry` controls. | **P1**    | Fixed CSS variables, light-theme overrides, modal scroll, `key={board.id}`, and missing UI controls.        |
| **Shell Execution**                         | Partial        | Safe `KANBAN_*` env isolation in place; UTF-8 truncation could split multi-byte chars; Windows timeout didn't kill child tree.                      | **P1**    | Added UTF-8 boundary trimming and Windows `taskkill /T /F` fallback.                                        |
| **Acceptance Tests & Docs**                 | Partial        | Missing E2E coverage for A–I, runtime version `0.1.0` mismatch, template variable typos in `USER_GUIDE.md`.                                         | **P1/P2** | Added `tests/acceptance.test.ts` (A–I), harmonized `1.0.0`, and updated docs.                               |

---

## Known Limitations (By Design in V1)

1. **Antigravity Host Communication:** The MCP server cannot read internal Antigravity chat histories or wake an idle agent proactively. Pending instructions rely on `app.sendMessage` when the UI is open or on the agent polling `instruction_get_pending` via MCP.
2. **Shell Actions:** `kanban_run_shell_action` executes configured column commands via `/bin/sh -c` (POSIX) or `cmd.exe /c` (Windows) inside `board.workspacePath` and is restricted to `["app"]`-only UI invocation.
