import {
  type CSSProperties,
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { sortColumns } from "../../shared/defaults.js";
import { STAGE_COLORS } from "../theme.js";
import { ErrorBanner } from "./ErrorBanner.js";
import { CardActionHistorySection } from "./card-modal/CardActionHistorySection.js";
import { CardAgentRunsSection } from "./card-modal/CardAgentRunsSection.js";
import { CardChecklistAndFiles } from "./card-modal/CardChecklistAndFiles.js";
import { CardConversationSection } from "./card-modal/CardConversationSection.js";
import {
  buildPartialCardUpdate,
  createInitialCardDraft,
  mergeCardDraftWithRemote,
  type CardDraftField,
  type CardDraftState,
  type CardModalProps,
} from "./card-modal/cardDraftHelpers.js";
import { CardGitSection } from "./card-modal/CardGitSection.js";
import { CardLinkedCardsSection } from "./card-modal/CardLinkedCardsSection.js";
import { CardMetadataForm } from "./card-modal/CardMetadataForm.js";

export {
  buildPartialCardUpdate,
  createInitialCardDraft,
  mergeCardDraftWithRemote,
  type CardDraftField,
  type CardDraftState,
  type CardModalProps,
} from "./card-modal/cardDraftHelpers.js";

export function CardModal({
  board,
  card,
  isBusy,
  isMutating,
  canMessage,
  errorMessage,
  onClearError,
  onClose,
  onSelectCard,
  onUpdateCard,
  onMoveCard,
  onDeleteCard,
  onArchiveCard,
  onLinkCards,
  onSendMessage,
  onRetryInstruction,
  onApproveAgentRun,
  onRequestAgentRunChanges,
  gitStatus,
  onLinkGit,
  onRunAction,
  onOpenLinkedFile,
}: CardModalProps) {
  const [draft, setDraft] = useState<CardDraftState>(() =>
    createInitialCardDraft(card),
  );
  const [dirtyFields, setDirtyFields] = useState<Set<CardDraftField>>(
    () => new Set(),
  );
  const lastCardIdRef = useRef(card.id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [activeTab, setActiveTab] = useState<
    "details" | "context" | "activity"
  >("details");

  useEffect(() => {
    const cardChanged = lastCardIdRef.current !== card.id;
    lastCardIdRef.current = card.id;
    if (cardChanged) {
      setDraft(createInitialCardDraft(card));
      setDirtyFields(new Set());
      setConfirmDelete(false);
      setActiveTab("details");
      return;
    }
    setDraft((prev) => mergeCardDraftWithRemote(prev, card, dirtyFields));
  }, [card, dirtyFields]);

  const handleUpdateDraft = (
    patch: Partial<CardDraftState>,
    dirtyField: CardDraftField,
  ) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirtyFields((prev) => {
      if (prev.has(dirtyField)) return prev;
      const next = new Set(prev);
      next.add(dirtyField);
      return next;
    });
  };

  const handleSaveDetails = async (e: FormEvent) => {
    e.preventDefault();
    const payload = buildPartialCardUpdate(card, draft, dirtyFields);
    if (!payload) return;
    const res = await onUpdateCard(payload);
    if (res) {
      setDirtyFields(new Set());
    }
  };

  const sortedColumns = useMemo(
    () => sortColumns(board.columns),
    [board.columns],
  );
  const column =
    sortedColumns.find((c) => c.id === card.columnId) ?? sortedColumns[0];
  const colorToken = column ? STAGE_COLORS[column.color] : STAGE_COLORS.blue;
  const cardRuns = useMemo(
    () => board.actionHistory.filter((run) => run.cardId === card.id),
    [board.actionHistory, card.id],
  );
  const contextCount =
    card.linkedCardIds.length +
    card.gitCommits.length +
    (card.gitBranch ? 1 : 0);
  const activityCount = useMemo(
    () =>
      board.messages.filter((m) => m.cardId === card.id).length +
      board.agentRuns.filter((r) => r.taskId === card.id).length +
      cardRuns.length,
    [board.messages, board.agentRuns, card.id, cardRuns.length],
  );

  const actionBtnStyle = {
    "--btn-bg": colorToken.btnBg,
    "--btn-border": colorToken.btnBorder,
    "--btn-text": colorToken.btnText,
    "--btn-glow": colorToken.glow,
  } as CSSProperties;

  return (
    <div className="kg-modal-backdrop" onClick={onClose}>
      <div className="kg-modal" onClick={(e) => e.stopPropagation()}>
        <div className="kg-modal-header">
          <div className="kg-card-badges">
            <span className={`chip chip-mono ${colorToken.chipClass}`}>
              {card.id}
            </span>
            {column && (
              <span className={`chip ${colorToken.chipClass}`}>
                {column.title}
              </span>
            )}
          </div>
          <button
            type="button"
            className="kg-btn kg-btn-sm kg-btn-icon"
            onClick={onClose}
            aria-label="Close card details"
          >
            ✕
          </button>
        </div>

        <div className="kg-modal-body">
          <ErrorBanner message={errorMessage} onDismiss={onClearError} />

          <div
            className="kg-filter-pills"
            role="tablist"
            aria-label="Card sections"
            style={{ marginBottom: 12 }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "details"}
              className={`kg-filter-pill ${activeTab === "details" ? "active" : ""}`}
              onClick={() => setActiveTab("details")}
            >
              Details
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "context"}
              className={`kg-filter-pill ${activeTab === "context" ? "active" : ""}`}
              onClick={() => setActiveTab("context")}
            >
              Context &amp; Git{contextCount > 0 ? ` (${contextCount})` : ""}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "activity"}
              className={`kg-filter-pill ${activeTab === "activity" ? "active" : ""}`}
              onClick={() => setActiveTab("activity")}
            >
              Discussion &amp; Runs
              {activityCount > 0 ? ` (${activityCount})` : ""}
            </button>
          </div>

          {activeTab === "details" && (
            <>
              <CardMetadataForm
                card={card}
                sortedColumns={sortedColumns}
                draft={draft}
                isMutating={isMutating}
                onUpdateDraft={handleUpdateDraft}
                onMoveCard={onMoveCard}
                onSubmit={handleSaveDetails}
              />

              <CardChecklistAndFiles
                card={card}
                onUpdateCard={onUpdateCard}
                onOpenLinkedFile={onOpenLinkedFile}
              />
            </>
          )}

          {activeTab === "context" && (
            <>
              <CardGitSection
                card={card}
                gitStatus={gitStatus}
                isMutating={isMutating}
                onLinkGit={onLinkGit}
              />

              <CardLinkedCardsSection
                board={board}
                card={card}
                isMutating={isMutating}
                onSelectCard={onSelectCard}
                onLinkCards={onLinkCards}
              />
            </>
          )}

          {activeTab === "activity" && (
            <>
              <CardConversationSection
                board={board}
                card={card}
                isMutating={isMutating}
                canMessage={canMessage}
                onSendMessage={onSendMessage}
                onRetryInstruction={onRetryInstruction}
              />

              <CardAgentRunsSection
                board={board}
                card={card}
                isMutating={isMutating}
                onApproveAgentRun={onApproveAgentRun}
                onRequestAgentRunChanges={onRequestAgentRunChanges}
                onOpenLinkedFile={onOpenLinkedFile}
              />

              <CardActionHistorySection cardRuns={cardRuns} />
            </>
          )}
        </div>

        <div className="kg-modal-footer">
          <div className="kg-card-badges">
            {confirmDelete ? (
              <>
                <button
                  type="button"
                  disabled={isMutating}
                  className="kg-btn kg-btn-danger kg-btn-sm"
                  onClick={async () => {
                    const res = await onDeleteCard(card.id);
                    if (res) onClose();
                  }}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  className="kg-btn kg-btn-sm"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isMutating}
                className="kg-btn kg-btn-danger kg-btn-sm"
                onClick={() => setConfirmDelete(true)}
              >
                Delete card
              </button>
            )}

            {onArchiveCard && card.archivedAt === null && (
              <button
                type="button"
                disabled={isMutating}
                className="kg-btn kg-btn-sm"
                onClick={async () => {
                  const res = await onArchiveCard(card.id);
                  if (res) onClose();
                }}
              >
                Archive
              </button>
            )}
          </div>

          {card.type === "task" && column?.action && (
            <button
              type="button"
              disabled={isBusy}
              className="kg-action-btn"
              style={actionBtnStyle}
              onClick={() => onRunAction(card)}
            >
              <span>
                {isBusy
                  ? "…"
                  : column.action.kind === "shell_command"
                    ? "⌘"
                    : "▶"}
              </span>
              <span>{isBusy ? "Running..." : column.action.label}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
