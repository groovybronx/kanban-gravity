# DDD-08 — Step P2.2: Advanced Project Knowledge & Semantic/Tag Search

**Date:** 2026-12-08
**Card / Scope:** `DDD-08` (Board: `ddd`) — Step P2.2
**Parent Roadmap:** [`2026-12-07_01-implementation-plan-v1-p2-p3.md`](./2026-12-07_01-implementation-plan-v1-p2-p3.md)

---

## 1. Objectives & Invariants

Extend Project Knowledge with structured categories, cycle-safe superseding history, token-budget ranking in `ContextBuilder` (`project_get_context`), and 100% local multi-term/tag relevance search across cards, decisions, and messages.

### Architectural Invariants

- **100% local scoring:** Weighted local tokenization and field/tag scoring only (no external vector DB or network calls).
- **Backward compatibility:** `Decision.category` is nullable (`null` by default); existing `knowledge_search` and `project_get_context` MCP contracts remain backward-compatible with optional new parameters.
- **Human-in-the-loop:** Decisions always start as `"proposed"` and are never auto-approved; user data is never auto-deleted.
- **Strict context preservation:** `activeTask` and `pendingInstructions` are always preserved in `ContextBuilder`, even under a tight `tokenBudget`.

---

## 2. Files to Touch

| Layer                  | File                                                                                     | Planned Changes                                                                                                                                                   |
| :--------------------- | :--------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Shared Schemas**     | `src/shared/types.ts`                                                                    | Add `KnowledgeCategorySchema` (`goals \| requirements \| constraints \| architecture \| conventions`) and nullable `category` on `DecisionSchema`.                |
| **SQLite Persistence** | `src/server/repositories/SqliteRepository.ts`                                            | Add `category TEXT` column to `decisions` (with idempotent `ALTER TABLE` migration for existing `kanban.db`), update `readBoard`/`writeBoard`.                    |
| **Domain Service**     | `src/server/services/KnowledgeService.ts`                                                | Cycle-safe `supersedeDecision` + `getDecisionChain`, token-budgeted `buildContext`, weighted multi-term/tag `searchKnowledge`.                                    |
| **MCP Gateway**        | `src/server/mcp.ts`                                                                      | Extend `project_get_context` (`tokenBudget`), `knowledge_propose_decision` (`category`), and `knowledge_search` (`category`, `tags`, `includeMessages`, `limit`). |
| **UI**                 | `src/ui/hooks/useKanbanApp.ts`, `src/ui/components/KnowledgePanel.tsx`, `src/ui/App.tsx` | Category selector/filter, decision supersede chain & diff view, unified global search / command bar across cards, notes, decisions, and messages.                 |
| **Tests**              | `tests/knowledge.test.ts` (and/or `tests/mcp.test.ts`, `tests/sqliteRepository.test.ts`) | Unit & integration tests for supersede cycles, `ContextBuilder` budget/ranking, weighted search, and SQLite `category` migration.                                 |

---

## 3. Implementation Checklist

### 3.1 Structured Knowledge Categories

- [ ] Add `KnowledgeCategorySchema = z.enum(["goals", "requirements", "constraints", "architecture", "conventions"])` in `src/shared/types.ts`.
- [ ] Add `category: KnowledgeCategorySchema.nullable().default(null)` to `DecisionSchema` in `src/shared/types.ts`.
- [ ] Update `SqliteRepository.ts` `decisions` table DDL with `category TEXT` and add idempotent `PRAGMA table_info(decisions)` + `ALTER TABLE decisions ADD COLUMN category TEXT` migration for existing databases.
- [ ] Update `SqliteRepository.readBoard` and `SqliteRepository.writeBoard` to persist `decision.category`.
- [ ] Accept optional `category` in `KnowledgeService.proposeDecision`, `knowledge_propose_decision`, and `knowledge_search`.
- [ ] Add category selector and category filter badges in `src/ui/components/KnowledgePanel.tsx`.

### 3.2 Cycle-Safe Superseding Chains (`supersededById`) & Diff/History View

- [ ] Update `KnowledgeService.supersedeDecision` to traverse `replacement.supersededById` transitively with a `visited` `Set<string>` and reject cycles (`A -> B -> A` or longer) with `KanbanStoreError("INVALID_STATE", ...)`.
- [ ] Handle missing replacement or missing chain targets gracefully without infinite loops.
- [ ] Add a cycle-safe `getDecisionChain(board, decisionId)` helper returning ordered chain entries and comparable fields (`title`, `description`, `rationale`, `category`, `tags`).
- [ ] Render the superseding chain (`D1 → D2 → D3`) and field diff/history view in `src/ui/components/KnowledgePanel.tsx`.

### 3.3 `ContextBuilder` Token-Budget Ranking (`project_get_context`)

- [ ] Extend `KnowledgeService.buildContext(boardId?, taskId?, options?: { tokenBudget?: number })` with deterministic local token estimation (`Math.ceil(JSON.stringify(value).length / 4)`).
- [ ] Enforce strict allocation priority:
  1. **Always preserved:** `project`, `activeTask`, and `pendingInstructions` (never dropped even under tight `tokenBudget`).
  2. **Relevance-ranked:** `linkedCards`, `pinnedNotes`, and `approvedDecisions` (excluding `superseded`/`rejected`/`archived`, scored by tag overlap with `activeTask`, category, pin/favorite status, and recency).
  3. **Remaining budget:** `activeAgentRuns`, `recentMessages`, and `recentActivity` included up to remaining budget.
- [ ] Expose optional `tokenEstimate` / `truncated` metadata on `ProjectContextBundle` without breaking existing fields.
- [ ] Add optional `tokenBudget: z.number().int().positive().optional()` to `project_get_context` in `src/server/mcp.ts`.

### 3.4 Local Multi-Term & Tag Relevance Search (`knowledge_search` & UI)

- [ ] Implement local weighted tokenizer in `KnowledgeService.searchKnowledge` (lowercase normalization, multi-term matching, field weights: `tags` > `title` > `category` > `description`/`rationale`/`notes` > `messages.content`).
- [ ] Support optional filters (`category`, `tags`, `includeMessages`, `limit`) while preserving top-level `decisions` and `notes` fields in the result for backward compatibility (alongside `cards` and `messages` matches).
- [ ] Extend `knowledge_search` input schema in `src/server/mcp.ts` with optional `category`, `tags`, `includeMessages`, and `limit`.
- [ ] Add unified global search / command bar in `src/ui/App.tsx` and `src/ui/hooks/useKanbanApp.ts` to search and jump to cards, notes, decisions, and messages.

---

## 4. Risks & Mitigations

| Risk                                               | Impact                                            | Mitigation                                                                                                                            |
| :------------------------------------------------- | :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------ |
| Existing `kanban.db` missing `decisions.category`  | Startup read/write SQL error                      | Idempotent `PRAGMA table_info(decisions)` check + `ALTER TABLE` during repository initialization.                                     |
| Very tight `tokenBudget` drops critical task state | Agent loses `activeTask` or `pendingInstructions` | Allocate `project`, `activeTask`, and `pendingInstructions` unconditionally before counting budget for secondary items.               |
| Pre-existing cycle in stored `supersededById`      | Infinite loop in chain traversal or UI render     | Always guard traversal with a `visited` `Set<string>` in both `KnowledgeService` and `KnowledgePanel.tsx`, and block cycles on write. |
| Breaking `knowledge_search` callers                | Existing MCP tests or consumers fail              | Keep `decisions` and `notes` arrays at top level of response and make all new parameters optional.                                    |

---

## 5. Verification Plan

- [ ] Add unit & integration tests covering:
  - Supersede cycle rejection (`A -> B -> A`, self-supersede, missing/unapproved replacement).
  - `ContextBuilder` relevance ranking, exclusion of archived/rejected/superseded items, and preservation of `activeTask` + `pendingInstructions` under tight `tokenBudget`.
  - Multi-term and tag-weighted search across `decisions`, `cards`/`notes`, and `messages`, including `category` filtering and empty/missing-target edge cases.
  - SQLite `decisions.category` migration on an existing database.
- [ ] Run `pnpm typecheck` with zero errors.
- [ ] Run `pnpm test` with all suites passing.
- [ ] Run `pnpm build` with zero errors.
- [ ] Check off `Step P2.2` items in [`2026-12-07_01-implementation-plan-v1-p2-p3.md`](./2026-12-07_01-implementation-plan-v1-p2-p3.md) once all checks pass.
