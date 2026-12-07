# Kanban Gravity V1 — Test Report

**Date:** 2026-12-07  
**Version:** `1.0.0`

---

## Automated Verification Results

All checks were executed after the final code and documentation edits:

| Check            | Command                    | Result             | Details                                                    |
| :--------------- | :------------------------- | :----------------- | :--------------------------------------------------------- |
| TypeScript       | `pnpm typecheck`           | **PASSED**         | `tsconfig.server.json` and `tsconfig.ui.json` — 0 errors   |
| Unit & E2E Suite | `pnpm test` (`vitest run`) | **PASSED (37/37)** | 6 test files, 37 tests passed in 973ms                     |
| Production Build | `pnpm build`               | **PASSED**         | `dist/ui/index.html` (682.62 kB) + `dist/server/` compiled |

### Test Files Breakdown

- `tests/template.test.ts`: **2/2 passed**
- `tests/store.test.ts`: **7/7 passed**
- `tests/services.test.ts`: **4/4 passed**
- `tests/mcp.test.ts`: **8/8 passed**
- `tests/actionRunner.test.ts`: **7/7 passed**
- `tests/acceptance.test.ts`: **9/9 passed** (End-to-End Scenarios A through I)

---

## Acceptance Scenarios Coverage (A–I)

- **Test A (Idea Capture & Restart Persistence):** Verified idea creation via MCP survives full `KanbanStore` + `McpServer` restart on the same data directory.
- **Test B (Idea Conversion):** Verified converting 1 idea into 2 tasks preserves the original idea (`ideaStatus: "converted"`, notes, bidirectional `linkedCardIds`).
- **Test C (Note Lifecycle):** Verified note creation, pinning, `card_search` (`pinnedOnly`, `includeArchived`), `card_archive`, and `restore`.
- **Test D (Conversation Separation):** Verified `project:general` (`cardId: null`) and task-scoped threads (`card:<id>`) remain isolated.
- **Test E (Async Instructions):** Verified `queued -> failed (retryCount: 2) -> delivered -> acknowledged`, `includeDelivered: false`, idempotent double-ack, and rejection of regressions from `acknowledged`.
- **Test F (Agent Runs):** Verified `startRun` rejects ideas, `agent_update_run` rejects `"approved"`, `completeRun` leaves `taskStatus` independent, and `agent_approve_run` requires `awaiting_review`.
- **Test G (Project Knowledge):** Verified proposed decisions remain `proposed` until explicit approval and cannot be superseded by unapproved decisions.
- **Test H (Security):** Verified cross-board isolation, malformed input rejection, shell injection payload isolation in `KANBAN_CARD_TITLE`, and read-only `open_kanban` without mutating `activeBoardId`.
- **Test I (V1 → V2 Migration):** Verified V1 data upgrade, `boards.v1.bak.json` preservation, `taskStatus` inference, `actionHistory` retention, and `CORRUPT_STORE` non-destructive error handling.

---

## Manual Verification Scope

UI interactions in Antigravity Side Pane and Full Page (`pnpm run install:plugin`) should be spot-checked visually by the user after installation, as Vitest runs in Node.js without a live Antigravity Electron webview host.
