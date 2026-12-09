import { useEffect, useMemo, useState } from "react";
import { sortColumns } from "../shared/defaults.js";
import type { AgentTarget, Card, CardType } from "../shared/types.js";
import { computeNotificationCounts } from "../shared/notifications.js";
import { ActionsTab } from "./components/ActionsTab.js";
import { ActivityTimelineTab } from "./components/ActivityTimelineTab.js";
import { BoardSettingsModal, NewCardModal } from "./components/BoardModals.js";
import { BoardTab } from "./components/BoardTab.js";
import { CardModal } from "./components/CardModal.js";
import { ConversationsTab } from "./components/ConversationsTab.js";
import { GlobalSearchModal } from "./components/GlobalSearchModal.js";
import { HistoryTab } from "./components/HistoryTab.js";
import { IdeasNotesTab } from "./components/IdeasNotesTab.js";
import { OverviewTab } from "./components/OverviewTab.js";
import { PipelineTab } from "./components/PipelineTab.js";
import { useKanbanApp } from "./hooks/useKanbanApp.js";
import { STAGE_COLORS } from "./theme.js";

type ActiveTab =
  | "overview"
  | "board"
  | "ideas"
  | "conversations"
  | "activity"
  | "actions"
  | "history";
type BoardLayout = "lanes" | "list";

export function App() {
  const kanban = useKanbanApp();

  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [boardLayout, setBoardLayout] = useState<BoardLayout>(() =>
    typeof window !== "undefined" && window.innerWidth >= 780
      ? "lanes"
      : "list",
  );
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [agentTargetOverride, setAgentTargetOverride] = useState<
    AgentTarget | "column_default"
  >("column_default");
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [newCardDefaultColumn, setNewCardDefaultColumn] = useState<
    string | undefined
  >(undefined);
  const [newCardDefaultType, setNewCardDefaultType] = useState<
    CardType | undefined
  >(undefined);
  const [showNewCardModal, setShowNewCardModal] = useState(false);
  const [showBoardModal, setShowBoardModal] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [focusedDecision, setFocusedDecision] = useState<{
    id: string;
    nonce: number;
  } | null>(null);
  const [conversationFocusNonce, setConversationFocusNonce] = useState(0);
  const [knowledgeFocusNonce, setKnowledgeFocusNonce] = useState(0);
  const [editingColumnId, setEditingColumnId] = useState<string | null>(null);

  const board = kanban.view?.board ?? null;
  const { taskCount, libraryCount } = useMemo(() => {
    if (!board) return { taskCount: 0, libraryCount: 0 };
    let tasks = 0;
    let library = 0;
    for (const c of board.cards) {
      if (c.archivedAt !== null) continue;
      if (c.type === "task") tasks += 1;
      else library += 1;
    }
    return { taskCount: tasks, libraryCount: library };
  }, [board]);
  const selectedCard =
    board && selectedCardId
      ? (board.cards.find((c) => c.id === selectedCardId) ?? null)
      : null;

  useEffect(() => {
    if (
      board &&
      stageFilter !== "all" &&
      !board.columns.some((c) => c.id === stageFilter)
    ) {
      setStageFilter("all");
    }
  }, [board, stageFilter]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowGlobalSearch((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleMoveDirection = async (cardId: string, direction: -1 | 1) => {
    if (!board) return;
    const sortedColumns = sortColumns(board.columns);
    const card = board.cards.find((c) => c.id === cardId);
    if (!card) return;
    const currentIdx = sortedColumns.findIndex((c) => c.id === card.columnId);
    const targetCol = sortedColumns[currentIdx + direction];
    if (!targetCol) return;
    await kanban.moveCard(cardId, targetCol.id);
  };

  const handleConfigureStageAction = (columnId: string) => {
    setEditingColumnId(columnId);
    setActiveTab("actions");
  };

  const handleRunAction = (card: Card) =>
    void kanban.runColumnAction(
      card,
      agentTargetOverride === "column_default"
        ? undefined
        : agentTargetOverride,
    );

  const handleOpenNewCard = (columnId?: string, type?: CardType) => {
    setNewCardDefaultColumn(columnId);
    setNewCardDefaultType(type);
    setShowNewCardModal(true);
  };

  return (
    <div className="kg-shell">
      {!board ? (
        <div className="kg-main">
          {kanban.errorMessage && (
            <div className="kg-error-banner">
              <span>{kanban.errorMessage}</span>
              <button
                type="button"
                className="kg-btn kg-btn-sm"
                onClick={kanban.clearError}
              >
                Dismiss
              </button>
            </div>
          )}
          <div className="kg-glass kg-center-state">
            <span>
              {kanban.isConnected
                ? "Loading Kanban Gravity board..."
                : "Connecting to Antigravity MCP host..."}
            </span>
            {kanban.isConnected && kanban.errorMessage && (
              <button
                type="button"
                className="kg-btn kg-btn-primary kg-btn-sm"
                onClick={() => void kanban.refreshBoard()}
              >
                Retry
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <header className="kg-header">
            <div className="kg-header-top">
              <div className="kg-title-wrap">
                <div className="kg-title-row">
                  <h1 className="kg-title">{board.name}</h1>
                  <span className="chip chip-teal chip-mono">
                    {board.keyPrefix}
                  </span>
                  {kanban.isMutating && (
                    <span className="chip chip-blue">Syncing...</span>
                  )}
                </div>
                <p className="kg-subtitle">
                  {board.workspacePath
                    ? `Workspace · ${board.workspacePath}`
                    : "No workspace linked · click ⚙ to set workspacePath"}
                </p>
              </div>

              <div className="kg-header-actions">
                <button
                  type="button"
                  className="kg-btn kg-btn-icon"
                  title="Search project (Cmd/Ctrl+K)"
                  onClick={() => setShowGlobalSearch(true)}
                >
                  🔍
                </button>
                <button
                  type="button"
                  className="kg-btn kg-btn-primary"
                  title="Quick capture: idea, note or task"
                  onClick={() =>
                    handleOpenNewCard(
                      undefined,
                      activeTab === "board" ? "task" : undefined,
                    )
                  }
                >
                  <span>+</span>
                  <span>New Card</span>
                </button>
                <button
                  type="button"
                  className={`kg-btn kg-btn-icon ${activeTab === "actions" ? "kg-btn-primary" : ""}`}
                  title="Stage actions"
                  aria-pressed={activeTab === "actions"}
                  onClick={() => setActiveTab("actions")}
                >
                  ▶
                </button>
                <button
                  type="button"
                  className={`kg-btn kg-btn-icon ${activeTab === "history" ? "kg-btn-primary" : ""}`}
                  title="Activity log"
                  aria-pressed={activeTab === "history"}
                  onClick={() => setActiveTab("history")}
                >
                  🕓
                </button>
                <button
                  type="button"
                  className="kg-btn kg-btn-icon"
                  title="Board settings & create board"
                  onClick={() => setShowBoardModal(true)}
                >
                  ⚙
                </button>
                <button
                  type="button"
                  className="kg-btn kg-btn-icon"
                  title="Refresh board"
                  onClick={() => void kanban.refreshBoard()}
                >
                  ↻
                </button>
              </div>
            </div>

            <div className="kg-controls-row">
              <div className="kg-select-wrap grow">
                <select
                  aria-label="Select board"
                  className="kg-select"
                  value={board.id}
                  onChange={(e) => {
                    setStageFilter("all");
                    void kanban.selectBoard(e.target.value);
                  }}
                >
                  {(kanban.view?.boards ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.columnCount} stages · {item.cardCount}{" "}
                      cards)
                    </option>
                  ))}
                </select>
                <span className="kg-select-chevron">▾</span>
              </div>

              <div className="kg-select-wrap">
                <select
                  aria-label="Agent action target"
                  className="kg-select"
                  value={agentTargetOverride}
                  onChange={(e) =>
                    setAgentTargetOverride(
                      e.target.value as AgentTarget | "column_default",
                    )
                  }
                  title={
                    kanban.capabilities.canMessage
                      ? "Override where Agent Prompt actions are dispatched"
                      : "Global view: agent prompts copy to clipboard (open side pane in a conversation to send directly)"
                  }
                >
                  <option value="column_default">Stage default</option>
                  <option value="current">
                    {kanban.capabilities.canMessage
                      ? "Current chat"
                      : "Copy prompt"}
                  </option>
                  <option value="new">New chat</option>
                  <option value="context_only">Context pill</option>
                </select>
                <span className="kg-select-chevron">▾</span>
              </div>
            </div>

            <nav className="kg-tabs" aria-label="Kanban sections">
              <button
                type="button"
                className={`kg-tab ${activeTab === "overview" ? "active" : ""}`}
                onClick={() => setActiveTab("overview")}
              >
                Overview
              </button>
              <button
                type="button"
                className={`kg-tab ${activeTab === "board" ? "active" : ""}`}
                onClick={() => setActiveTab("board")}
              >
                Board <span className="kg-tab-count">{taskCount}</span>
              </button>
              <button
                type="button"
                className={`kg-tab ${activeTab === "ideas" ? "active" : ""}`}
                onClick={() => setActiveTab("ideas")}
              >
                Ideas &amp; Notes{" "}
                <span className="kg-tab-count">
                  {libraryCount +
                    computeNotificationCounts(board).proposedDecisions}
                </span>
              </button>
              <button
                type="button"
                className={`kg-tab ${activeTab === "conversations" ? "active" : ""}`}
                onClick={() => setActiveTab("conversations")}
              >
                Conversations
                {computeNotificationCounts(board).pendingInstructions > 0 && (
                  <span className="kg-tab-count kg-badge-amber">
                    {computeNotificationCounts(board).pendingInstructions}
                  </span>
                )}
              </button>
              <button
                type="button"
                className={`kg-tab ${activeTab === "activity" ? "active" : ""}`}
                onClick={() => setActiveTab("activity")}
              >
                Activity{" "}
                <span className="kg-tab-count">
                  {board.activityEvents.length}
                </span>
              </button>
            </nav>
            {(() => {
              const notices = computeNotificationCounts(board);
              if (notices.totalAttention === 0) return null;
              return (
                <div
                  className="kg-attention-bar"
                  aria-label="In-app notifications"
                >
                  {notices.awaitingReviewRuns > 0 && (
                    <button
                      type="button"
                      className="chip chip-amber kg-attention-badge"
                      onClick={() => setActiveTab("overview")}
                    >
                      {notices.awaitingReviewRuns} awaiting review
                    </button>
                  )}
                  {notices.blockedTotal > 0 && (
                    <button
                      type="button"
                      className="chip chip-rose kg-attention-badge"
                      onClick={() => setActiveTab("overview")}
                    >
                      {notices.blockedTotal} blocked
                    </button>
                  )}
                  {notices.proposedDecisions > 0 && (
                    <button
                      type="button"
                      className="chip chip-violet kg-attention-badge"
                      onClick={() => {
                        setActiveTab("ideas");
                        setKnowledgeFocusNonce((n) => n + 1);
                      }}
                    >
                      {notices.proposedDecisions} proposed
                    </button>
                  )}
                  {notices.pendingInstructions > 0 && (
                    <button
                      type="button"
                      className={`chip ${notices.failedInstructions > 0 ? "chip-rose" : "chip-amber"} kg-attention-badge`}
                      onClick={() => setActiveTab("conversations")}
                    >
                      {notices.pendingInstructions} pending instruction
                      {notices.pendingInstructions === 1 ? "" : "s"}
                      {notices.failedInstructions > 0
                        ? ` (${notices.failedInstructions} failed)`
                        : ""}
                    </button>
                  )}
                </div>
              );
            })()}
          </header>

          <main className="kg-main">
            {kanban.errorMessage && (
              <div className="kg-error-banner">
                <span>{kanban.errorMessage}</span>
                <button
                  type="button"
                  className="kg-btn kg-btn-sm"
                  onClick={kanban.clearError}
                >
                  Dismiss
                </button>
              </div>
            )}

            {activeTab === "overview" && (
              <OverviewTab
                board={board}
                onSelectCard={setSelectedCardId}
                onOpenBoard={() => setActiveTab("board")}
                onOpenIdeas={() => setActiveTab("ideas")}
                onApproveRun={kanban.approveAgentRun}
                onFailRun={kanban.failAgentRun}
              />
            )}

            {activeTab === "board" && (
              <>
                <div
                  className="kg-filter-bar"
                  role="group"
                  aria-label="Board layout"
                >
                  <button
                    type="button"
                    className={`kg-btn kg-btn-sm ${boardLayout === "lanes" ? "kg-btn-primary" : ""}`}
                    onClick={() => setBoardLayout("lanes")}
                  >
                    Lanes
                  </button>
                  <button
                    type="button"
                    className={`kg-btn kg-btn-sm ${boardLayout === "list" ? "kg-btn-primary" : ""}`}
                    onClick={() => setBoardLayout("list")}
                  >
                    List
                  </button>
                </div>
                {boardLayout === "list" ? (
                  <PipelineTab
                    board={board}
                    stageFilter={stageFilter}
                    busyCardId={kanban.busyCardId}
                    onChangeStageFilter={setStageFilter}
                    onSelectCard={setSelectedCardId}
                    onMoveDirection={(cardId, dir) =>
                      void handleMoveDirection(cardId, dir)
                    }
                    onRunAction={handleRunAction}
                    onConfigureStageAction={handleConfigureStageAction}
                    onOpenNewCard={handleOpenNewCard}
                  />
                ) : (
                  <BoardTab
                    key={board.id}
                    board={board}
                    busyCardId={kanban.busyCardId}
                    onSelectCard={setSelectedCardId}
                    onMoveDirection={(cardId, dir) =>
                      void handleMoveDirection(cardId, dir)
                    }
                    onMoveToColumn={(cardId, colId) =>
                      void kanban.moveCard(cardId, colId)
                    }
                    onRunAction={handleRunAction}
                    onConfigureStageAction={handleConfigureStageAction}
                    onOpenNewCard={handleOpenNewCard}
                  />
                )}
              </>
            )}

            {activeTab === "ideas" && (
              <IdeasNotesTab
                key={board.id}
                board={board}
                isMutating={kanban.isMutating}
                focusedDecision={focusedDecision}
                focusKnowledgeNonce={knowledgeFocusNonce}
                onSelectCard={setSelectedCardId}
                onNewCard={() => handleOpenNewCard(undefined, "idea")}
                onUpdateCard={kanban.updateCard}
                onArchiveCard={kanban.archiveCard}
                onConvertIdea={kanban.convertIdeaToTask}
                onProposeDecision={kanban.proposeDecision}
                onApproveDecision={kanban.approveDecision}
                onRejectDecision={kanban.rejectDecision}
                onSupersedeDecision={kanban.supersedeDecision}
              />
            )}

            {activeTab === "conversations" && (
              <ConversationsTab
                key={board.id}
                board={board}
                canMessage={kanban.capabilities.canMessage}
                isMutating={kanban.isMutating}
                focusGeneralNonce={conversationFocusNonce}
                onSelectCard={setSelectedCardId}
                onSendMessage={kanban.sendConversationMessage}
                onQueueInstruction={kanban.queueInstruction}
                onRetryInstruction={kanban.retryInstruction}
                onAcknowledgeInstruction={kanban.acknowledgeInstruction}
              />
            )}

            {activeTab === "actions" && (
              <ActionsTab
                key={board.id}
                board={board}
                initialEditingColumnId={editingColumnId}
                onSaveColumns={kanban.saveColumns}
              />
            )}

            {activeTab === "history" && (
              <HistoryTab board={board} onSelectCard={setSelectedCardId} />
            )}

            {activeTab === "activity" && (
              <ActivityTimelineTab
                key={board.id}
                board={board}
                onSelectCard={setSelectedCardId}
              />
            )}
          </main>

          {selectedCard && (
            <CardModal
              key={selectedCard.id}
              board={board}
              card={selectedCard}
              isBusy={kanban.busyCardId === selectedCard.id}
              isMutating={kanban.isMutating}
              canMessage={kanban.capabilities.canMessage}
              errorMessage={kanban.errorMessage}
              onClearError={kanban.clearError}
              onClose={() => setSelectedCardId(null)}
              onSelectCard={setSelectedCardId}
              onUpdateCard={kanban.updateCard}
              onMoveCard={(cardId, colId) => kanban.moveCard(cardId, colId)}
              onDeleteCard={kanban.deleteCard}
              onArchiveCard={kanban.archiveCard}
              onLinkCards={kanban.linkCards}
              onSendMessage={kanban.sendConversationMessage}
              onRetryInstruction={kanban.retryInstruction}
              onApproveAgentRun={kanban.approveAgentRun}
              onRequestAgentRunChanges={kanban.requestAgentRunChanges}
              gitStatus={kanban.gitStatus}
              onLinkGit={kanban.linkGitToCard}
              onRunAction={(card) =>
                void kanban.runColumnAction(
                  card,
                  agentTargetOverride === "column_default"
                    ? undefined
                    : agentTargetOverride,
                )
              }
              onOpenLinkedFile={(filePath) =>
                void kanban.openLinkedFile(filePath)
              }
            />
          )}

          {showNewCardModal && (
            <NewCardModal
              board={board}
              defaultColumnId={newCardDefaultColumn}
              defaultType={newCardDefaultType}
              errorMessage={kanban.errorMessage}
              onClearError={kanban.clearError}
              onClose={() => setShowNewCardModal(false)}
              onCreateCard={kanban.createCard}
            />
          )}

          {showBoardModal && (
            <BoardSettingsModal
              board={board}
              totalBoards={kanban.view?.boards.length ?? 1}
              errorMessage={kanban.errorMessage}
              onClearError={kanban.clearError}
              onClose={() => setShowBoardModal(false)}
              onUpdateBoard={kanban.updateBoard}
              onCreateBoard={kanban.createBoard}
              onDeleteBoard={kanban.deleteBoard}
            />
          )}

          {showGlobalSearch && (
            <GlobalSearchModal
              board={board}
              onClose={() => setShowGlobalSearch(false)}
              onSelectCard={(cardId) => setSelectedCardId(cardId)}
              onSelectDecision={(decisionId) => {
                setFocusedDecision({ id: decisionId, nonce: Date.now() });
                setActiveTab("ideas");
              }}
              onSelectGeneralMessage={() => {
                setConversationFocusNonce((n) => n + 1);
                setActiveTab("conversations");
              }}
            />
          )}
        </>
      )}

      {kanban.toasts.length > 0 && (
        <div className="kg-toast-stack" role="status" aria-live="polite">
          {kanban.toasts.map((toast) => {
            const tone = STAGE_COLORS[toast.tone];
            return (
              <div
                key={toast.id}
                className="kg-toast"
                style={{ borderColor: tone.btnBorder }}
              >
                <div className="kg-toast-head">
                  <div className="kg-card-badges">
                    <span
                      className="kg-dot"
                      style={{
                        background: tone.hex,
                        boxShadow: `0 0 8px ${tone.hex}`,
                      }}
                    />
                    <span>{toast.title}</span>
                  </div>
                  <button
                    type="button"
                    className="kg-btn kg-btn-sm kg-btn-icon"
                    onClick={() => kanban.dismissToast(toast.id)}
                  >
                    ✕
                  </button>
                </div>
                <p className="kg-toast-detail">{toast.detail}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
