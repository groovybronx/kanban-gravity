# Implementation Plan — DDD-24: Expose Full Card/Checklist Details in MCP Text Output & Persist Draft Plan Outputs

**Card:** `DDD-24`  
**Board:** `ddd`  
**Date:** 2026-12-09  
**Status:** Planned

---

## 1. Goal & Context

Two related workflow improvements in **Kanban Gravity**:

1. **Full MCP Text Visibility (`src/server/mcp.ts`)**:  
   When an MCP host forwards only `content[0].text` (dropping or hiding `structuredContent`), `card_get` and other read tools (`project_get_context`, `conversation_get`, `card_search`, `knowledge_search`, `instruction_get_pending`) currently return one-line summaries or counters. As a result, the model cannot see `checklist`, `description`, `notes`, `linkedFiles`, `tags`, decisions, or messages.  
   We will introduce shared, clean Markdown/text formatting helpers in `src/server/mcp.ts` (or a dedicated `src/server/formatters.ts` module imported by `mcp.ts`) so `content[0].text` exposes all essential fields while `structuredContent` remains untouched for UI backward compatibility.

2. **Automatic "Draft Plan" Persistence (`src/shared/defaults.ts`, `plugin/skills/kanban-workflow/SKILL.md`)**:  
   Update the default `Draft Plan` column action `promptTemplate` so the agent automatically persists generated plans to `docs/plans/YYYY-MM-DD_NN-<slug>-plan.md` (or as a linked `note` card if `board.workspacePath` is unset) and records the link on the target card (`linkedFiles` / `conversation_add_message`) **without overwriting** the card's existing `checklist`, `description`, or `notes`.

---

## 2. Files to Touch

| File                                                                      | Purpose                                                                                                                                                                                                                                                                                                                                             |
| :------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server/formatters.ts` _(new, or helpers inside `src/server/mcp.ts`)_ | Shared, strictly typed formatting helpers (`formatCardDetailsText`, `formatProjectContextText`, `formatConversationText`, `formatCardSearchText`, `formatKnowledgeSearchText`, `formatPendingInstructionsText`, plus `truncateText`).                                                                                                               |
| `src/server/mcp.ts`                                                       | Wire the formatting helpers into `card_get`, `project_get_context`, `conversation_get`, `card_search`, `knowledge_search`, and `instruction_get_pending` via `okJsonResult(...)`. Keep `structuredContent` unchanged.                                                                                                                               |
| `src/shared/defaults.ts`                                                  | Update the `plan` column's `Draft Plan` `promptTemplate` with explicit instructions to save the plan to `docs/plans/YYYY-MM-DD_NN-<slug>-plan.md` (falling back to a linked note when `board.workspacePath` is unset), link/record it on the card, and preserve existing `checklist`/`description`/`notes`.                                         |
| `plugin/skills/kanban-workflow/SKILL.md`                                  | Document the plan-persistence convention (`docs/plans/` + `linkedFiles` / `conversation_add_message`) and warn agents to read the card first and never overwrite `checklist` arrays unintentionally.                                                                                                                                                |
| `tests/mcp.test.ts`                                                       | Add assertions verifying `content[0].text` contains full card details (`description`, `notes`, `acceptanceCriteria`, `checklist` `[x]`/`[ ]`, `linkedFiles`, `linkedCardIds`, `tags`, status) for `card_get`, and itemized details for `project_get_context`, `conversation_get`, `card_search`, `knowledge_search`, and `instruction_get_pending`. |
| `tests/template.test.ts` _(if applicable)_                                | Verify the updated default `Draft Plan` `promptTemplate` renders expected placeholders (`{{card.id}}`, `{{card.title}}`, `{{board.workspacePath}}`, etc.) cleanly.                                                                                                                                                                                  |

---

## 3. Detailed Design

### 3.1. Shared Text Formatters (`src/server/formatters.ts` or `src/server/mcp.ts`)

Extracting formatting into `src/server/formatters.ts` keeps `src/server/mcp.ts` lean and makes unit testing straightforward:

1. **`truncateText(value: string, maxLen: number): string`**  
   Normalizes whitespace/newlines as needed for single-line previews and appends `…` when exceeding `maxLen`.
2. **`formatCardDetailsText(card: Card, columnTitle?: string): string`** (used by `card_get` and `activeTask` in `project_get_context`):
   - Header: `Card <id> (<type>): <title>`
   - Metadata line: `Stage: <columnTitle> | Priority: <priority> | Status: <taskStatus|ideaStatus|noteStatus>` (+ `| BLOCKED: <blockerReason>` if `card.blocked`)
   - Optional single-line fields (omitted when empty): `Tags`, `Category`, `Assignee`, `Due`, `Git Branch`
   - Sections (omitted when empty):
     - `## Description` -> full `card.description`
     - `## Acceptance Criteria` -> full `card.acceptanceCriteria`
     - `## Notes` -> full `card.notes` (and `## Exploration Notes` for ideas if non-empty)
     - `## Checklist` -> `- [x] <text> (<id>)` / `- [ ] <text> (<id>)`
     - `## Linked Files` -> `- <path>`
     - `## Linked Cards` -> `- <cardId>`
     - `## Git Commits` -> `- <sha> (<message>)` (if non-empty)
3. **`formatProjectContextText(bundle: ProjectContextBundle): string`** (used by `project_get_context`):
   - Project header (`name`, `id`, `workspacePath`, `tokenEstimate`, `truncated`).
   - `activeTask`: full or detailed card summary via `formatCardDetailsText(bundle.activeTask)`.
   - `approvedDecisions`: bullet list `- [<id>] <title>: <truncated decision>` (or `(none)`).
   - `pinnedNotes`: bullet list `- [<id>] <title>: <truncated notes/description>`.
   - `linkedCards`: bullet list `- [<type>] <id>: <title> (<priority>)`.
   - `recentMessages`: bullet list `- [<createdAt>] <authorType> (<authorName>): <truncated body>`.
   - `pendingInstructions`: bullet list `- [<id>] (<status>) -> <targetAgent ?? "any">: <truncated body>`.
   - `activeAgentRuns`: bullet list `- [<id>] <cardId> (<status>): <summary>`.
4. **`formatConversationText(messages: Message[]): string`** (used by `conversation_get`):
   - Header `Retrieved N message(s).` followed by each message:  
     `- [<createdAt>] <authorType> (<authorName>)[card:<cardId>]: <body>`
5. **`formatCardSearchText(cards: Card[]): string`** (used by `card_search`):
   - Header `Found N card(s).` followed by each card with type, id, title, priority, status, tags (if any), checklist progress (`done/total` if non-empty), `BLOCKED` flag if true, and a short `truncateText(description || notes, 120)` preview.
6. **`formatKnowledgeSearchText(result: KnowledgeSearchResult): string`** (used by `knowledge_search`):
   - Summary header with counts, followed by non-empty sections for `Decisions`, `Notes`, `Cards`, and `Messages` with IDs, titles/statuses, and concise previews.
7. **`formatPendingInstructionsText(instructions: PendingInstruction[]): string`** (used by `instruction_get_pending`):
   - Header `Found N pending instruction(s).` followed by `- [<id>] (<status>) target=<targetAgent ?? "any"> card=<cardId ?? "none"}: <body>`.

### 3.2. `Draft Plan` Template (`src/shared/defaults.ts`)

Update the `plan` column's `Draft Plan` `promptTemplate` so it instructs the agent to:

- Break down files to touch, risks, and verification steps.
- Persist the plan:
  - If `{{board.workspacePath}}` is set: write to `docs/plans/YYYY-MM-DD_NN-<card-slug>-plan.md` (incrementing `NN` if a file for that date already exists).
  - If no workspace is linked: create a linked note (`kanban_create_card` with `type: "note"` + `card_link`).
- Record the plan on `{{card.id}}`:
  - Call `card_get` first to read existing `linkedFiles` and `checklist`.
  - Append the new plan path to `linkedFiles` via `kanban_update_card` (preserving all existing `linkedFiles`, and **without** passing/overwriting `checklist`, `description`, or `notes`), and log a summary via `conversation_add_message`.
- Once approved, move the card to `Develop` (or start an agent run).

### 3.3. Skill Documentation (`plugin/skills/kanban-workflow/SKILL.md`)

Add a concise subsection under Card & Knowledge workflows:

- Document the `docs/plans/YYYY-MM-DD_NN-<slug>-plan.md` convention and `linkedFiles` + `conversation_add_message` recording.
- Explicitly warn that `kanban_update_card` replaces array fields (`checklist`, `linkedFiles`, `tags`) when provided, so agents must always preserve existing items (read via `card_get` first) and omit `checklist` when only adding `linkedFiles`.

---

## 4. Risks & Mitigations

| Risk                                                              | Mitigation                                                                                                                                                                                              |
| :---------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Context bloat on large boards**                                 | `card_get` outputs full card details (single card), while list tools (`project_get_context`, `card_search`, `knowledge_search`) use `truncateText` on body previews so `content[0].text` stays concise. |
| **Breaking existing UI or tests**                                 | Keep `structuredContent` 100% identical on all tools; only enrich `content[0].text`.                                                                                                                    |
| **Existing `boards.json` still having old `Draft Plan` template** | Expected per assumptions (never overwrite user-customized boards). Documented clearly; new boards and default columns get the updated template.                                                         |
| **Checklist accidental overwrite**                                | Explicitly guarded in `Draft Plan` `promptTemplate` and `SKILL.md` ("call `card_get` first, omit `checklist` when updating `linkedFiles`").                                                             |

---

## 5. Verification Steps

1. **Type-checking:**

   ```bash
   pnpm typecheck
   ```

2. **Unit & Integration Tests:**

   ```bash
   pnpm test
   ```

   Verify all existing tests pass and new assertions in `tests/mcp.test.ts` (and `tests/template.test.ts`) confirm `content[0].text` exposes full card/checklist/context/search/conversation details.
3. **Production Build:**

   ```bash
   pnpm build
   ```

4. **Manual Smoke Check (optional after build):**
   Run `card_get` on `DDD-24` to confirm `content[0].text` renders description, notes, checklist `[x]`/`[ ]`, and `linkedFiles`.
