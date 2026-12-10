# Kanban Gravity — Operating Playbooks

Role-agnostic JSON call patterns for efficient, live Kanban Gravity workflows.

---

## Playbook 1: Cold-Start Board Discovery & Multi-Board Disambiguation

1. Load context in one call:

   ```json
   { "tool": "project_get_context", "arguments": { "tokenBudget": 5000 } }
   ```

2. If `project.workspacePath` does not match the current repository (or you need to pick among boards), list boards:

   ```json
   { "tool": "kanban_list_boards", "arguments": {} }
   ```

3. When you need the board's real column IDs (`pipeline`) and dashboard counts:

   ```json
   {
     "tool": "project_get_overview",
     "arguments": { "boardId": "board-a1b2c3d4" }
   }
   ```

---

## Playbook 2: Idea Exploration & Batch Conversion (`card_convert`)

1. Search existing cards and knowledge first (in parallel):
   - `card_search({ query: "<topic>", type: "idea" })`
   - `knowledge_search({ query: "<topic>" })`
2. Create or refine the `idea` card:

   ```json
   {
     "tool": "kanban_create_card",
     "arguments": {
       "type": "idea",
       "title": "Add OAuth PKCE flow",
       "description": "Exploratory concept for PKCE login."
     }
   }
   ```

   Update exploration notes as needed: `kanban_update_card({ cardId: "KBG-3", ideaStatus: "exploring", explorationNotes: "..." })`.

3. Once ready, verify the target column is not `role: "done"` (inspect `pipeline` via `project_get_overview` if needed; pass `columnId` explicitly if the first column could be terminal), then batch-convert into linked tasks:

   ```json
   {
     "tool": "card_convert",
     "arguments": {
       "ideaId": "KBG-3",
       "actor": "agent",
       "tasks": [
         { "title": "Implement PKCE challenge generator", "priority": "high" },
         { "title": "Add PKCE integration tests" }
       ]
     }
   }
   ```

---

## Playbook 3: Planning / Refinement Run (`autoAdvance: false`)

Use `autoAdvance: false` whenever a run is meant to refine scope or draft a plan **without** prematurely jumping the task into an execution (`active`) or `review` column:

1. Start the run without advancing the column (in parallel with `project_get_context({ taskId, tokenBudget: 5000 })` if decisions/notes are needed):

   ```json
   {
     "tool": "agent_start_run",
     "arguments": {
       "taskId": "KBG-12",
       "runId": "run-5678",
       "autoAdvance": false,
       "summary": "Drafting implementation plan"
     }
   }
   ```

2. Write the plan to `docs/plans/YYYY-MM-DD_NN-<slug>-plan.md` (if `workspacePath` is set) or create a `type: "note"` card and link it via `card_link({ sourceCardId: "KBG-12", targetCardId: "<noteId>" })`.
3. Safely attach the plan path to `linkedFiles` (see Playbook 6) and post a summary via `conversation_add_message({ cardId: "KBG-12", content: "...", authorType: "agent" })`.
4. Complete the run with `autoAdvance: false` so the task remains in its planning column for review:

   ```json
   {
     "tool": "agent_complete_run",
     "arguments": {
       "runId": "run-5678",
       "status": "awaiting_review",
       "autoAdvance": false,
       "summary": "Plan drafted and linked to KBG-12.",
       "touchedFiles": ["docs/plans/2026-12-10_01-oauth-pkce-plan.md"]
     }
   }
   ```

---

## Playbook 4: Implementation Run (`role: "active"` -> `role: "review"`)

1. **Start:** Start/promote the run (auto-advances forward to the board's `role: "active"` execution column), verify `alreadyActive` is not `true` before proceeding, and link the current branch:

   ```json
   {
     "tool": "agent_start_run",
     "arguments": {
       "taskId": "KBG-12",
       "runId": "run-5678",
       "summary": "Implementing PKCE flow"
     }
   }
   ```

   ```json
   {
     "tool": "git_link_card",
     "arguments": {
       "cardId": "KBG-12",
       "runId": "run-5678",
       "linkCurrentBranch": true,
       "actor": "agent"
     }
   }
   ```

2. **Live milestones:**
   - Update run progress at meaningful milestones: `agent_update_run({ runId: "run-5678", summary: "Core PKCE helper done", touchedFiles: ["src/auth/pkce.ts"] })`.
   - Propose durable choices after checking `knowledge_search`: `knowledge_propose_decision({ title: "...", category: "architecture", rationale: "..." })`.
3. **Complete (sequence Git link before run completion):** Once tests/typechecks pass, first link verified commit SHAs so `gitCommitSha` and `card.gitCommits` are not overwritten by `agent_complete_run`:

   ```json
   {
     "tool": "git_link_card",
     "arguments": {
       "cardId": "KBG-12",
       "runId": "run-5678",
       "linkCurrentBranch": true,
       "commitShas": ["a1b2c3d"],
       "linkModifiedFiles": true,
       "actor": "agent"
     }
   }
   ```

   Then complete the run (auto-advances forward to `role: "review"`) and acknowledge handled instructions in parallel:

   ```json
   {
     "tool": "agent_complete_run",
     "arguments": {
       "runId": "run-5678",
       "status": "awaiting_review",
       "summary": "Implemented PKCE flow; pnpm typecheck and pnpm test passed.",
       "touchedFiles": ["src/auth/pkce.ts", "tests/pkce.test.ts"]
     }
   }
   ```

   ```json
   {
     "tool": "instruction_acknowledge",
     "arguments": { "instructionId": "inst-1234", "actor": "agent" }
   }
   ```

---

## Playbook 5: Custom Review Stages & Terminal `role: "done"` Gate

Boards may define multiple `review`-role columns (e.g., `QA`, `UAT`, `Staging`, `Deploy`).

1. To inspect actual columns before moving a card between custom stages, call `project_get_overview({})` and read `pipeline` (or `kanban_get_board({})` if `role` is needed).
2. Only call `kanban_move_card({ cardId, targetColumnId, actor: "agent" })` using an exact `columnId` from the board.
3. **Never** move a task into a `role: "done"` column or set `taskStatus: "done"` without explicit user confirmation.

---

## Playbook 6: Blocker Recovery & Safe Array Merging

- **Report a blocker immediately:**
  `agent_report_blocker({ taskId: "KBG-12", runId: "run-5678", blockerReason: "Waiting on OAuth client ID in .env" })`
- **Resume after unblock:**
  1. Clear the block (`kanban_update_card({ cardId: "KBG-12", blocked: false })`), which automatically re-queues any `blocked` run on that task.
  2. Call `agent_start_run({ taskId: "KBG-12" })` to promote the re-queued run back to `running`.
- **Safe array updates (`tags`, `linkedFiles`, `checklist`):**
  1. Read current arrays via `card_get({ cardId: "KBG-12" })` (unless already present in `project_get_context`).
  2. Merge your additions/toggles while respecting bounds (`tags <= 20`, `linkedFiles <= 30`, `checklist <= 50`).
  3. Call `kanban_update_card({ cardId: "KBG-12", linkedFiles: mergedFiles })` omitting unchanged arrays and text fields.
