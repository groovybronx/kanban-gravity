# Implementation Plan — DDD-46: Fix UI State Races in useKanbanApp, CardModal Idea/Note Gating & CSS Contrast

**Card:** `DDD-46` (Board: `ddd`, Stage: `Plan`, Priority: `high`)  
**Tags:** `review`, `ui`, `ux`, `css`

---

## 1. Goal & Architectural Summary

Eliminate UI mutation race conditions, card-type UI mismatches (`idea`/`note` vs `task`), stale board-switch state, and light-mode/Side-Pane visual defects across `src/ui/` without altering backend Zod schemas or MCP tool contracts.

---

## 2. Step-by-Step Implementation & Files to Touch

### Step 1 — `useKanbanApp.ts` Mutation Counter, Error Surfacing & Auto-Refresh

- **File:** `src/ui/hooks/useKanbanApp.ts`
- **Changes:**
  1. Replace the boolean `isMutating` state (`setIsMutating(true/false)`) with a `pendingMutations` counter (`const [pendingMutations, setPendingMutations] = useState(0); const isMutating = pendingMutations > 0;`) using `beginMutation()` / `endMutation()` helpers (`Math.max(0, count - 1)` in `finally` blocks) so concurrent mutations never clear the busy indicator prematurely or underflow.
  2. In `appInstance.ontoolresult`, surface `result.isError` errors cleanly, and replace the silent `.catch(() => {})` on silent board refresh with explicit error surfacing (`setErrorMessage`).
  3. Add `isError` checks on `updateModelContext` and `instruction_*` (`queueInstruction`, `retryInstruction`, `acknowledgeInstruction`) calls so host/tool rejections always surface to the user.
  4. Add `window` `focus` and `document` `visibilitychange` listeners (when `visibilityState === "visible"` and connected) to refresh the active board (`kanban_get_board`), guarded against overlapping refreshes.

### Step 2 — `CardModal.tsx` Idea/Note Gating & Dirty-Draft Protection

- **File:** `src/ui/components/CardModal.tsx`
- **Changes:**
  1. **Task-only gating:** Hide Pipeline stage selector and column action trigger on `idea` and `note` cards (`card.type === "task"` only).
  2. **Idea/Note controls:** Expose `ideaStatus` (`inbox` / `exploring` / `planned` / `converted` / `archived`) for `idea` cards, `pinned` / `favorite` toggles for `idea` and `note` cards, and `Archive` action (`onArchiveCard`) where appropriate.
  3. **Dirty-draft protection:** Track `isDirty` on local form fields (`title`, `description`, `notes`, `tagsText`, `priority`, `explorationNotes`). When `card` prop updates from a background refresh (`focus`/`visibilitychange` or `ontoolresult`), only sync local state if `!isDirty` (or if `card.id` changed). Reset `isDirty` after a successful save.
  4. **Delete guard:** Disable the `Delete` button while `isMutating` is true.

### Step 3 — `GlobalSearchModal.tsx`, `styles.css` Light-Mode Contrast & Side Pane Wrapping

- **Files:** `src/ui/components/GlobalSearchModal.tsx`, `src/ui/styles.css`
- **Changes:**
  1. In `GlobalSearchModal.tsx`: change `.kg-modal-head` to `.kg-modal-header` for consistent modal header styling, and add an `Escape` keydown handler (ignoring `e.isComposing`) to close the modal.
  2. In `styles.css`:
     - Audit and fix `html[data-theme="light"]` contrast bugs (text, muted labels, chips, borders, buttons, modal surfaces) to ensure readable WCAG AA contrast.
     - Ensure `.kg-header` and its action/tab controls wrap cleanly in narrow Side Pane (~300px) without horizontal overflow or clipped controls.

### Step 4 — `App.tsx`, `PipelineTab.tsx`, `KnowledgePanel.tsx` & Shared `theme.ts` Badges

- **Files:** `src/ui/App.tsx`, `src/ui/components/PipelineTab.tsx`, `src/ui/components/KnowledgePanel.tsx`, `src/ui/theme.ts`, `src/ui/components/CardModal.tsx`, `src/ui/components/BoardTab.tsx`
- **Changes:**
  1. **`App.tsx`:** Add `key={board.id}` to `<BoardTab />` and `<IdeasNotesTab />` so local filters/selections reset on board switch; memoize derived header/tab counts with `useMemo`.
  2. **`PipelineTab.tsx`:** Replace `board.agentRuns.find((r) => r.taskId === card.id)` with `latestRunByTask(board)` (moved/imported from `theme.ts` or `BoardTab.tsx`) so the most recent run is always shown.
  3. **`KnowledgePanel.tsx`:** Add inline or `window.confirm` / two-step confirmation before invoking `onRejectDecision(decision.id)` to prevent accidental rejection.
  4. **`theme.ts`:** Centralize shared `AGENT_RUN_BADGE` (and related status badge maps) in `src/ui/theme.ts` and reuse them in `CardModal.tsx`, `OverviewTab.tsx`, and `PipelineTab.tsx` instead of duplicating maps.

---

## 3. Risks & Mitigations

| Risk                                                                   | Impact                                        | Mitigation                                                                                                      |
| :--------------------------------------------------------------------- | :-------------------------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| `pendingMutations` counter stuck > 0 on unhandled exception            | UI buttons remain disabled                    | Always wrap `beginMutation()` with `try / finally { endMutation(); }` and clamp with `Math.max(0, c - 1)`.      |
| Dirty-draft guard blocks legitimate remote updates after save          | Stale form fields after `Save`                | Clear `isDirty` immediately on successful `onUpdateCard` and whenever `card.id` changes.                        |
| `focus`/`visibilitychange` triggers excessive `kanban_get_board` calls | Flicker or redundant MCP traffic              | Debounce/throttle refresh and skip if a fetch is already in flight.                                             |
| Light-mode CSS fixes regress dark-mode styles                          | Contrast or surface regressions in dark theme | Scope light-mode overrides strictly under `html[data-theme="light"]` and verify both themes after `pnpm build`. |

---

## 4. Verification Steps

1. Run `pnpm typecheck` — verify zero TypeScript errors across `tsconfig.server.json` and `tsconfig.ui.json`.
2. Run `pnpm test` — verify all existing unit/integration tests pass.
3. Run `pnpm build` — verify single-file UI (`dist/ui/index.html`) and server (`dist/server/`) bundle cleanly.
4. Manual / Side Pane (~300px) & Full Page smoke check in both light and dark themes (modal `Escape`, `idea`/`note` gating, board switch reset, `Reject` confirmation).
