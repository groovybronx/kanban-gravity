# Plan 5 — Code Deduplication & Consolidation

> **Goal:** Eliminate verified code duplication across `src/shared/`, `src/server/`, and `src/ui/` in four independent, verifiable batches—reducing boilerplate, preventing schema/UI drift, and keeping all existing MCP contracts and SQLite persistence invariants intact.
> **Tracking Rule:** Every step and sub-task below must be checked off (`[x]`) and verified (`pnpm typecheck`, `pnpm test`, `pnpm build`) before marking complete.

---

## 1. Context & Motivation

Following Plan 2 (MCP modularization), Plan 3 (UI decomposition), and Plan 4 (SQLite persistence simplification), a full scan of `src/` identified remaining cross-cutting and module-local duplications:

- **Shared bounds & stage aliases** are duplicated across `src/shared/types.ts`, `src/shared/defaults.ts`, server services, and `src/server/mcp/*.ts`.
- **Card / active-task lookup & validation** (`CARD_NOT_FOUND`, `type !== "task"`, `archivedAt !== null`) is repeated across 5 services and `cardTools.ts`, while `AgentService.ts`, `ConversationService.ts`, and `KnowledgeService.ts` repeat entity-lookup and status-guard boilerplate.
- **UI mutation hooks** (`useMcpHost.ts`, `useCardActions.ts`, `useConversationsAndKnowledge.ts`) repeat `!app` / `!view` guards, `inFlightDirectCallsRef` tracking, `runBoardMutation(..., { refreshAfter: true })` + `pushToast(...)` wrappers, and instruction-delivery reload/toast sequences.
- **UI components** duplicate `AgentRun` badge maps (`CardItem.tsx`, `OverviewTab.tsx`, `theme.ts`), message lists & instruction retry/cooldown controls (`ConversationsTab.tsx`, `CardConversationSection.tsx`), modal shells (`BoardModals.tsx`, `CardModal.tsx`, `GlobalSearchModal.tsx`), two-step confirm buttons, and stage-action buttons.

### Out of Scope

- Changing MCP tool names, schemas, or backward-compatible response payloads.
- Changing SQLite schema (`schema_version`) or on-disk storage behavior.
- Over-abstracting trivial 1-line helpers where an extra import would reduce clarity without meaningful deduplication.

---

## 2. Implementation Plan (Batches)

### Batch 1 — Shared Constants, Stage Aliases & Predicates (`src/shared/`)

- [ ] **Centralize schema bounds & reusable Zod field schemas in `src/shared/types.ts`**:
  - Export shared `MAX_*` constants (`MAX_AGENT_RUNS`, `MAX_ACTION_HISTORY`, `MAX_MESSAGES`, `MAX_PENDING_INSTRUCTIONS`, `MAX_ACTIVITY_EVENTS`, `MAX_CARD_COMMITS`, `MAX_RUN_BRANCH_LENGTH`, `MAX_RUN_SHA_LENGTH`, `MAX_RUN_TOUCHED_FILES`) and reusable field schemas.
  - Replace duplicated constants and inline `.trim().min(1).max(...)` bounds in `src/server/services/{AgentService,CardService,ConversationService,ActivityService,GitService}.ts` and `src/server/mcp/{cardTools,agentTools,knowledgeTools,gitTools}.ts`.
- [ ] **Unify stage-column aliases & sorting helpers**:
  - Export `STAGE_COLUMN_ALIASES` and `DONE_COLUMN_TOKENS` from `src/shared/defaults.ts` and reuse them in `inferColumnRole` and `src/server/services/taskStageTransition.ts`.
  - Replace inline `[...columns].sort((a, b) => a.order - b.order)` in `src/server/services/CardService.ts` and `src/server/services/taskStageTransition.ts` with `sortColumns` from `src/shared/defaults.ts`.
- [ ] **Centralize active-task predicates & string/tag normalization**:
  - Add `isActiveTask(card)` and `getActiveTasks(board, columnId?)` to `src/shared/notifications.ts` (alongside `getActiveBlockedTasks`) and adopt them in `src/server/formatters.ts`, `BoardService.ts`, `CardService.ts`, `App.tsx`, `BoardTab.tsx`, `PipelineTab.tsx`, `OverviewTab.tsx`, and `ActionsTab.tsx`.
  - Add `parseTagInput(raw)` and `normalizeStringList(items)` in `src/shared/defaults.ts` and replace duplicated `.split(",")` / `.trim().filter(Boolean)` logic in `BoardModals.tsx`, `KnowledgePanel.tsx`, `cardDraftHelpers.ts`, `CardService.ts`, `AgentService.ts`, and `KnowledgeService.ts`.
- [ ] **Batch 1 Verification**: `pnpm typecheck`, `pnpm test`, and `pnpm build` pass.

### Batch 2 — Server Domain Helpers & Service Consolidation (`src/server/`)

- [ ] **Centralize card, task & column lookup helpers in `src/server/services/cardDomainHelpers.ts`**:
  - Export `findCardOrThrow(board, cardId)`, `findActiveTaskOrThrow(board, cardId, errorMessage?)`, and `findColumnOrThrow(board, columnId)`.
  - Replace duplicated lookup & `CARD_NOT_FOUND` / task / archived checks in `CardService.ts`, `ConversationService.ts`, `KnowledgeService.ts`, `AgentService.ts`, `GitService.ts` (including both occurrences in `linkGitToCard`), and `src/server/mcp/cardTools.ts` (`kanban_run_shell_action`).
- [ ] **Deduplicate `AgentService.ts` & `taskStageTransition.ts`**:
  - Extract `findAgentRunOrThrow`, `resolveStartRunStageTransition` (with a `noTransitionResult` helper in `taskStageTransition.ts`), and `applyGitHeadSnapshot` in `src/server/services/AgentService.ts`.
- [ ] **Deduplicate `ConversationService.ts` & `KnowledgeService.ts`**:
  - Extract `findInstructionOrThrow` (with `acknowledged` state guard) in `src/server/services/ConversationService.ts`.
  - Extract `findDecisionOrThrow` and `transitionProposedDecision` in `src/server/services/KnowledgeService.ts`.
  - Replace duplicated `supersededById` cycle traversal in `KnowledgeService.ts` with `getDecisionGraphChain` from `src/shared/knowledgeSearch.ts`, and cache `scoreContextRelevance` per item inside `KnowledgeService.buildContext`.
- [ ] **Consolidate storage & SQLite utilities**:
  - Extract `assertDirectoryExists` in `src/server/storageUtils.ts` for `src/server/actionRunner.ts` and `src/server/services/GitService.ts`.
  - Extract a shared timestamped `EEXIST`-retry path helper in `src/server/storageUtils.ts` for `writeRotatedBackup` and `markJsonMigratedToSqlite` (`src/server/migrations/jsonToSqlite.ts`).
  - Extract `ensureColumn(db, table, column, sqlDef)` and a `BOARD_CHILD_TABLES` constant in `src/server/repositories/SqliteRepository.ts`.
- [ ] **Batch 2 Verification**: `pnpm typecheck`, `pnpm test`, and `pnpm build` pass.

### Batch 3 — UI Hooks & Mutation Unification (`src/ui/hooks/`)

- [ ] **Unify raw tool execution in `src/ui/hooks/useMcpHost.ts`**:
  - Merge the shared `!app` guard, `inFlightDirectCallsRef` / `beginMutation()` / `endMutation()` tracking, `isError` extraction, and catch/toast handling between `executeToolCall` and `runBoardMutation` into one internal execution helper.
  - Support optional `boardId` auto-injection and `successToast` options on `runBoardMutation` (or a `mutateAndRefresh` helper).
- [ ] **Simplify entity-scoped mutation callbacks**:
  - Collapse the repeated `if (!view) return null; runBoardMutation(..., { refreshAfter: true, expectedBoardId: view.activeBoardId }); if (res) pushToast(...)` boilerplate in `src/ui/hooks/useCardActions.ts` (`archiveCard`, `convertIdeaToTask`, `linkCards`) and `src/ui/hooks/useConversationsAndKnowledge.ts` (`acknowledgeInstruction`, `proposeDecision`, `approveDecision`, `rejectDecision`, `supersedeDecision`, `approveAgentRun`, `failAgentRun`).
- [ ] **Extract instruction delivery & board-reload helpers**:
  - Extract `notifyDeliveryResult` and `refreshBoardIfCurrent` in `src/ui/hooks/useConversationsAndKnowledge.ts` (reused across `sendConversationMessage`, `queueInstruction`, and `retryInstruction`).
- [ ] **Batch 3 Verification**: `pnpm typecheck`, `pnpm test`, and `pnpm build` pass (including UI hook race tests).

### Batch 4 — UI Shared Components & Theme Consolidation (`src/ui/`)

- [ ] **Unify `AgentRun` badges & stage styling in `src/ui/theme.ts`**:
  - Consolidate `RUN_STATUS_BADGES` (`CardItem.tsx`) and `RUN_STATUS_LABELS` (`OverviewTab.tsx`) into `AGENT_RUN_BADGE` in `src/ui/theme.ts` (with an optional `compactLabel` field so badge colors never diverge).
  - Add `getStageAccentStyle(token)` and `getActionBtnStyle(token)` helpers in `src/ui/theme.ts` and use them in `CardItem.tsx`, `CardModal.tsx`, `ActionsTab.tsx`, and `ActivityTimelineTab.tsx`.
- [ ] **Extract `<MessageList />` & `<InstructionRetryActions />`**:
  - Create shared `src/ui/components/MessageList.tsx` and `src/ui/components/InstructionRetryActions.tsx` components and adopt them in both `src/ui/components/ConversationsTab.tsx` and `src/ui/components/card-modal/CardConversationSection.tsx`.
- [ ] **Extract `<ModalShell />`, `<ConfirmButton />` & `<StageActionButton />`**:
  - Create `src/ui/components/ModalShell.tsx` (handling backdrop click, `Escape` key, `role="dialog"`, `aria-modal="true"`, and header close) and adopt it in `BoardModals.tsx`, `CardModal.tsx`, and `GlobalSearchModal.tsx`.
  - Create `src/ui/components/ConfirmButton.tsx` (two-step confirm/cancel) and adopt it in `BoardModals.tsx`, `CardModal.tsx`, `ActionsTab.tsx`, and `KnowledgePanel.tsx`.
  - Create `src/ui/components/StageActionButton.tsx` and adopt it in `CardItem.tsx` and `CardModal.tsx`.
- [ ] **Clean up remaining UI form & render duplication**:
  - Map `PRIORITY_TOKENS` from `src/ui/theme.ts` for priority `<option>` lists in `BoardModals.tsx`, `IdeasNotesTab.tsx`, and `TaskFilterBar.tsx`.
  - Share board metadata form fields (`name`, `keyPrefix`, `description`, `workspacePath`) between `EditBoardForm` and `CreateBoardForm` in `BoardModals.tsx`.
  - Compute `computeNotificationCounts(board)` once per render in `src/ui/App.tsx`.
- [ ] **Batch 4 Verification**: `pnpm typecheck`, `pnpm test`, `pnpm build` (and optional `pnpm run install:plugin`) pass.

---

## 3. Global Validation Criteria

- [ ] `pnpm typecheck` passes with 0 errors.
- [ ] `pnpm test` passes all unit and integration tests.
- [ ] `pnpm build` produces `dist/ui/index.html` and `dist/server/` cleanly.
- [ ] Zero `any` introduced; all existing MCP tool contracts and SQLite data-retention guarantees preserved.
