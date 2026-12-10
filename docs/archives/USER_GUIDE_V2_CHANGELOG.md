# USER_GUIDE V2 Changelog & Technical Audit Report

**Target document:** `docs/USER_GUIDE.md`  
**Reference commit:** `8b3da4596d0e89f968271a516f3efd89cf7ec2b3` (`main`)

---

## 1. Summary of Changes (V1 → V2)

1. **Visual Documentation Layer (13 Mermaid Diagrams):**
   - **Diagram 1 — System Architecture:** Antigravity host bridge, React 19 UI (`aux_pane` / `global`), MCP server, 26 Model & App tools vs. 15 App-only tools, services, `SqliteRepository`, JSON migration, `GitService`, and non-sandboxed `actionRunner`.
   - **Diagram 2 — Project Information Model:** `erDiagram` showing `Board`, `Column`, `Card`, `CardLink`, `Message`, `PendingInstruction`, `Decision`, `AgentRun`, `ActionHistory`, and `ActivityEvent`, distinguishing SQL `FOREIGN KEY` constraints from logical references.
   - **Diagram 3 — Project Workflow:** `Backlog → Plan → Develop → Test → UAT → Deploy → Complete` with `Column.role`, WIP limits, `autoAdvance` transitions, and human-only `Complete` gate.
   - **Diagram 4 — Card Types & Lifecycle:** Decision tree for `idea`, `note`, `task`, `card_convert`, archiving vs. App-only deletion, and `findActiveTaskOrThrow` execution eligibility.
   - **Diagram 5 — Instruction Delivery Lifecycle:** State machine for `queued`, `sending`, `delivered`, `delivery_unknown`, `acknowledged`, and `failed`, including 5-minute startup lease recovery and exponential backoff.
   - **Diagram 6 — AgentRun Lifecycle:** State machine for `queued`, `running`, `awaiting_review`, `approved`, `failed`, and `blocked`, showing concurrency-exclusive rules and human-only approval.
   - **Diagram 7 — Human Review & Decision Lifecycle:** `proposed → approved / rejected / superseded` and `project_get_context` inclusion rules.
   - **Diagram 8 — Git Integration:** Observed read-only Git snapshots/verified commits vs. agent-reported metadata.
   - **Diagram 9 — Actions & Execution:** `agent_prompt` targets (`current`, `new`, `context_only`, clipboard fallback) and `shell_command` (timeout, `SAFE_ENV_KEYS`, `KANBAN_*` vars, non-sandbox execution, auto-block on failure).
   - **Diagram 10 — Storage Architecture:** `--data-dir` / `KANBAN_DATA_DIR`, SQLite WAL mode, `foreign_keys = ON`, `busy_timeout = 5000`, `fts_entries` vs. runtime in-memory search, and legacy JSON boundary.
   - **Diagram 11 — Backup, Migration & Recovery:** Cold-start V1/V2 JSON migration (`.v1.bak.json`, `.v2.bak.json`, `.migrated.<ts>.json`), `PRAGMA quick_check`, and `recoverInterruptedOperations`.
   - **Diagram 12 — Antigravity & Agent Communication:** `sequenceDiagram` covering instruction queueing, host bridge dispatch, `delivery_unknown`, MCP polling, and explicit communication limits.
   - **Diagram 13 — MCP Tool Visibility:** Breakdown of 26 `["model", "app"]` tools, 15 `["app"]`-only tools, and UI/host-only operations.

2. **Expanded MCP Tools Reference (All 41 Registered Tools):**
   - Organized into 6 logical groups (Board & Project Management, Card Management, Conversations & Instructions, Project Knowledge & Decisions, Agent Runs, Git Integration).
   - Every tool documents: exact name, purpose, visibility, required arguments, optional/nullable arguments, expected result, side effects, validation rules, typical use case, and restrictions/failure conditions.
   - Each group includes a summary table, realistic JSON workflow example, and safety/permission notes.

3. **Structural & Operational Enhancements:**
   - Added a Visual Table of Contents, dedicated **Human Control and Operational Safety** section, **Glossary** (Appendix A), and complete **Status & Enum Reference** (Appendix B).

---

## 2. Technical Discrepancies Discovered During Audit

| Source                                   | Documented Claim                                                                                                 | Actual Implementation                                                                                                                                                                                   |
| :--------------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `docs/USER_GUIDE.md` (V1) & `README.md`  | "Five primary navigation areas/tabs" including `Activity`.                                                       | `src/ui/App.tsx` has **4** primary `<nav>` tabs (`Overview`, `Board`, `Ideas & Notes`, `Conversations`); both `Actions` and `Activity` are secondary header icon buttons.                               |
| `docs/USER_GUIDE.md` (V1)                | `PRAGMA synchronous = NORMAL` explicitly set.                                                                    | `SqliteRepository.ts` does **not** set `PRAGMA synchronous`; it relies on SQLite's default for WAL mode.                                                                                                |
| `docs/USER_GUIDE.md` (V1)                | `{{runId}}` omitted from supported `agent_prompt` template variables table.                                      | `src/shared/template.ts` supports `{{runId}}`, and `src/server/seedDefaults.ts` uses it in default templates.                                                                                           |
| `docs/USER_GUIDE.md` (V1)                | `card_convert` listed `actor` indented under each `tasks[]` item.                                                | `src/server/mcp/cardTools.ts` defines `actor` as a **top-level** argument on `card_convert`.                                                                                                            |
| `docs/USER_GUIDE.md` (V1)                | `kanban_create_card` stated `columnId` is "relevant to tasks".                                                   | `CardService.ts` validates `columnId` with `findColumnOrThrow` and stores it on all card types (`idea`, `note`, `task`).                                                                                |
| `docs/USER_GUIDE.md` (V1)                | Implied FTS5 is used for project search.                                                                         | `fts_entries` and `SqliteRepository.searchFts` exist and are tested, but runtime `card_search`, `knowledge_search`, and `GlobalSearchModal` use in-memory `searchBoardKnowledge` / substring filtering. |
| `README.md`                              | Claims **39** MCP tools (26 Model & App, 13 App-only).                                                           | **41** registered tools (`26` Model & App, `15` App-only); `README.md` omits `instruction_mark_sending` and `instruction_mark_delivery_unknown`.                                                        |
| `README.md`                              | Claims 12 Vitest test files.                                                                                     | `tests/` contains **20** `*.test.ts` files.                                                                                                                                                             |
| `README.md`                              | Suggests `export KANBAN_APP_HTML="./dist/ui/index.html"`.                                                        | `src/server/index.ts` resolves relative to server `cwd`, which may differ from the repo root when launched by Antigravity.                                                                              |
| `plugin/skills/kanban-workflow/SKILL.md` | Shows `linkedCardIds` on `knowledge_propose_decision` and `status: "acknowledged"` on `instruction_acknowledge`. | Neither argument exists in `src/server/mcp/knowledgeTools.ts` or `conversationTools.ts`.                                                                                                                |

---

## 3. Source Files Inspected for Validation

- **Schemas, Defaults & Templates:** `package.json`, `src/shared/types.ts`, `src/shared/defaults.ts`, `src/shared/template.ts`, `src/shared/agentRunState.ts`, `src/shared/notifications.ts`, `src/shared/knowledgeSearch.ts`
- **MCP Server & Tool Registrations:** `src/server/index.ts`, `src/server/mcp.ts`, `src/server/mcp/registerTool.ts`, `src/server/mcp/boardTools.ts`, `src/server/mcp/cardTools.ts`, `src/server/mcp/conversationTools.ts`, `src/server/mcp/knowledgeTools.ts`, `src/server/mcp/agentTools.ts`, `src/server/mcp/gitTools.ts`
- **Services & Execution:** `src/server/seedDefaults.ts`, `src/server/actionRunner.ts`, `src/server/services/BoardService.ts`, `src/server/services/CardService.ts`, `src/server/services/cardDomainHelpers.ts`, `src/server/services/taskStageTransition.ts`, `src/server/services/ConversationService.ts`, `src/server/services/KnowledgeService.ts`, `src/server/services/AgentService.ts`, `src/server/services/GitService.ts`
- **Storage & Migrations:** `src/server/repositories/SqliteRepository.ts`, `src/server/repositories/StoreRepository.ts`, `src/server/migrations/jsonToSqlite.ts`, `src/server/storageUtils.ts`
- **UI & Host Bridge:** `src/ui/App.tsx`, `src/ui/hooks/useMcpHost.ts`, `src/ui/hooks/useBoardSync.ts`, `src/ui/hooks/useCardActions.ts`, `src/ui/hooks/useConversationsAndKnowledge.ts`, `src/ui/hooks/useGitStatus.ts`, `src/ui/components/GlobalSearchModal.tsx`, `src/ui/components/InstructionRetryActions.tsx`
- **Plugin & Documentation:** `plugin/plugin.json`, `plugin/mcp_config.json`, `plugin/bin/kanban-server`, `plugin/skills/kanban-workflow/SKILL.md`, `README.md`, `docs/USER_GUIDE.md`
