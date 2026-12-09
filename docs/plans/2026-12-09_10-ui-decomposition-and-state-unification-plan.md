# Plan 3 — UI Decomposition & State Unification

> **Goal:** Break up `useKanbanApp.ts` (1,648 lines), `CardModal.tsx` (1,459 lines), and `App.tsx` (650 lines), unify server-call & refresh handling to eliminate UI state races, and consolidate overlapping tabs/views.
> **Tracking Rule:** Every step and sub-task below must be checked off (`[x]`) and verified (`pnpm typecheck`, `pnpm test`, `pnpm build`) before marking complete.

---

## 1. Context & Motivation

- `src/ui/hooks/useKanbanApp.ts` (1,648 lines) packs 8 responsibilities into one hook returning a 30-key god-object. Six flows bypass `callTool` and duplicate `beginMutation`/`endMutation`/`extractToolErrorMessage` boilerplate, while `ontoolresult` fires `kanban_get_board` concurrently with explicit post-mutation refreshes.
- `src/ui/components/CardModal.tsx` (1,459 lines) has 22 props, 19 `useState` calls, and 9 stacked forms in a single component, plus an unused `mergeCardDraftWithRemote` helper re-implemented inside a 14-dependency `useEffect`.
- `src/ui/App.tsx` (650 lines) manages 7 top-level views (`overview`, `board`, `ideas`, `conversations`, `activity`, `actions`, `history`) with redundant surfaces (`BoardTab` vs `PipelineTab` with asymmetric filters; `HistoryTab` vs `ActivityTimelineTab` vs `OverviewTab` vs `CardModal`) and 3 imperative focus nonces (`focusedDecision`, `conversationFocusNonce`, `knowledgeFocusNonce`).

### Out of Scope

- Visual redesign or CSS theme overhaul (`src/ui/styles.css` can be cleaned up incrementally as components are split).
- Changing Antigravity host protocol calls (`@modelcontextprotocol/ext-apps`).

---

## 2. Implementation Plan

### Step 1 — Unify `useKanbanApp.ts` Server Calls & Split into Domain Hooks

- [ ] **Single server-call & refresh pipeline (`src/ui/hooks/useKanbanApp.ts` → `src/ui/hooks/`)**:
  - Route all 6 bypassing flows (`callThenRefresh`, `linkGitToCard`, `sendConversationMessage`, `queueInstruction`, `retryInstruction`, `runColumnAction`) through a single `executeToolCall` / `runBoardMutation` helper with consistent `beginMutation`/`endMutation`, `activeBoardIdRef` stale-board guard, and error extraction.
  - Eliminate redundant double refreshes between `ontoolresult` (`L410–426`) and explicit `kanban_get_board` calls (suppress `ontoolresult` refresh when an in-flight `executeToolCall` already handles the refresh).
- [ ] **Split `useKanbanApp.ts` into focused hooks**:
  - `src/ui/hooks/useMcpHost.ts` — `useApp`, `useHostStyles`, capability detection, `openLinkedFile`, toast stack.
  - `src/ui/hooks/useBoardSync.ts` — initial hydration, focus/visibility refresh guard, `refreshBoard`, board/column CRUD.
  - `src/ui/hooks/useGitStatus.ts` — `gitStatus` state, `refreshGitStatus`, `gitRequestSeqRef` race guard, `linkGitToCard`.
  - `src/ui/hooks/useCardActions.ts` — card CRUD, archive, convert, link, move, delete, `runColumnAction`.
  - `src/ui/hooks/useConversationsAndKnowledge.ts` — `sendConversationMessage`, `queueInstruction`, `retryInstruction`, `acknowledgeInstruction`, `proposeDecision`..`supersedeDecision`, `approveAgentRun`..`requestAgentRunChanges`.
  - Keep `useKanbanApp.ts` as a thin composer (or provide a lightweight `KanbanContext` so `App.tsx` does not thread 22 props down to `CardModal` and 13 props to `IdeasNotesTab`).

### Step 2 — Decompose `CardModal.tsx` (1,459 lines)

- [ ] **Consolidate draft state**:
  - Replace the 11 separate `useState` calls (`L232–242`) and the 14-dependency `useEffect` (`L264–312`) with a single `draft: CardDraftState` state updated via the existing `mergeCardDraftWithRemote` helper (`L61–109`).
- [ ] **Extract section sub-components under `src/ui/components/card-modal/`**:
  - `CardMetadataForm.tsx` (`L535–737`: title, description, column, status, priority, pinned/favorite, tags, blocked/blockerReason, notes)
  - `CardChecklistAndFiles.tsx` (`L739–852`: checklist CRUD + linked files CRUD + aux-pane opener)
  - `CardGitSection.tsx` (`L854–1023`: branch, commits, recent commit picker, modified files batch link)
  - `CardLinkedCardsSection.tsx` (`L1025–1078`)
  - `CardAgentRunsSection.tsx` (`L1080–1237`: timeline + Approve / Request changes form)
  - `CardConversationSection.tsx` (`L1239–1358`: thread messages + queued instructions + composer)
  - `CardActionHistorySection.tsx` (`L1360–1384`)

### Step 3 — Simplify `App.tsx`, Tabs & Cross-Tab Navigation

- [ ] **Unify `BoardTab` & `PipelineTab` filter state**:
  - Lift shared task filter state (`query`, `priorityFilter`, `blockedOnly`, `activeRunsOnly`, `stageFilter`) into a shared `TaskFilterBar` / `useTaskFilters` hook so switching between `Lanes` (`BoardTab`) and `List` (`PipelineTab`) preserves filters.
- [ ] **Consolidate `HistoryTab` & `ActivityTimelineTab`**:
  - Merge `HistoryTab` (`111` lines, `board.actionHistory`) into `ActivityTimelineTab` as a filterable `Action Runs` source/filter (or sub-view), removing the standalone `history` pseudo-tab from `App.tsx`.
- [ ] **Replace imperative focus nonces**:
  - Replace `focusedDecision`, `conversationFocusNonce`, and `knowledgeFocusNonce` (`App.tsx:51–56`) with a single typed navigation target `{ tab, subTab?, entityId? }` passed cleanly on navigation.
- [ ] **Sync `BoardSettingsModal` (`src/ui/components/BoardModals.tsx`)**:
  - Split `CreateBoardModal` and `EditBoardModal`, and sync edit form state if `board` changes while the modal is open.
- [ ] **Extract shared `ErrorBanner` component**:
  - Replace duplicated `kg-error-banner` markup across `App.tsx`, `CardModal.tsx`, and `BoardModals.tsx`.

---

## 3. Validation Criteria

- [ ] `pnpm typecheck` passes with 0 errors.
- [ ] `pnpm test` passes all tests including `tests/uiStateRaces.test.ts`.
- [ ] `pnpm build` builds `dist/ui/index.html` cleanly.
- [ ] `CardModal.tsx` and `useKanbanApp.ts` are each under 300 lines, acting purely as thin compositions of their sub-modules.
