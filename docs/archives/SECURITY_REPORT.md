# Kanban Gravity V1 — Security Report

**Date:** 2026-12-07  
**Version:** `1.0.0`

---

## 1. Shell Execution Security (`src/server/actionRunner.ts` & `src/server/mcp.ts`)

- **Command Injection Protection:** `kanban_run_shell_action` executes `column.action.command.trim()` directly without calling `renderActionTemplate`. Untrusted card fields (`title`, `description`, `notes`, `tags`, `linkedFiles`) are **never** interpolated into the shell command string; they are passed strictly via `KANBAN_*` environment variables.
- **Environment Isolation:** `buildSafeEnv` filters `process.env` through an explicit allowlist (`SAFE_ENV_KEYS`) before merging `KANBAN_*` variables, preventing host secrets from leaking to child processes.
- **Working Directory Validation:** `actionRunner.ts` resolves `board.workspacePath` and verifies `stats.isDirectory()` before spawning.
- **Process Tree & Output Hardening:**
  - Output is capped at 64 KiB (`MAX_OUTPUT_BYTES`) with UTF-8 multi-byte boundary trimming.
  - On POSIX, processes run in their own process group (`detached: true`) and receive `SIGTERM` followed by `SIGKILL` to `-pid` on timeout.
  - On Windows, `SIGKILL` timeout fallback invokes `taskkill /pid <pid> /T /F` to terminate descendant processes.
- **UI-Only Privilege:** `kanban_run_shell_action` and `kanban_save_columns` are restricted to `visibility: ["app"]` so models cannot configure or trigger arbitrary shell commands.

## 2. MCP Tool Authorization & Input Validation (`src/server/mcp.ts`)

- **App-Only Guardrails:** Destructive or human-only operations (`kanban_delete_card`, `kanban_create_board`, `kanban_update_board`, `kanban_delete_board`, `kanban_save_columns`, `kanban_run_shell_action`, `kanban_record_action_run`, `instruction_mark_delivered`, `instruction_fail`, `knowledge_approve_decision`, `knowledge_reject_decision`, `knowledge_supersede_decision`, `agent_approve_run`) are restricted to `visibility: ["app"]`.
- **Self-Approval Prevention:** `agent_update_run` (`["model", "app"]`) only accepts `queued | running | blocked`, and `AgentService.updateRun` explicitly blocks transitions to `"approved"` and mutations on terminal runs.
- **Cross-Board Isolation:** All card, conversation, instruction, decision, and agent run tools resolve `boardId` via `resolveBoard` and verify entity membership within that board (including `run.taskId === card.id` in `reportBlocker` and `taskId` existence in `queueInstruction`).
- **Schema Bounds:** MCP input schemas enforce `.trim().min(1)` and `.max()` bounds matching `src/shared/types.ts`.

## 3. Verified Security Test Coverage

Covered in `tests/acceptance.test.ts` (**Test H**) and `tests/actionRunner.test.ts`:

- Cross-board ID rejection (`card_get`, `agent_start_run`).
- Malformed/empty input rejection.
- Shell injection payload (`$(touch pwned) \`id\`; echo INJECTED`) passed in`card.title` without command execution.
- Model self-approval rejection on `agent_update_run`.
- `SIGTERM`-ignoring process group termination on timeout.
