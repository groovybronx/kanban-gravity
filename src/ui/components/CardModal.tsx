import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { sortColumns } from "../../shared/defaults.js";
import type {
  Board,
  Card,
  CardPriority,
  ChecklistItem,
  GitWorkspaceStatus,
  IdeaStatus,
  TaskStatus,
} from "../../shared/types.js";
import type {
  LinkGitToCardInput,
  RequestRunChangesInput,
  SendConversationMessageInput,
  UpdateCardInput,
} from "../hooks/useKanbanApp.js";
import { useDeadlineClock } from "../hooks/useDeadlineClock.js";
import {
  AGENT_RUN_BADGE,
  AUTHOR_BADGE,
  formatRelativeTime,
  formatRetryCooldown,
  INSTRUCTION_BADGE,
  PRIORITY_TOKENS,
  STAGE_COLORS,
} from "../theme.js";

export type CardDraftField =
  | "title"
  | "description"
  | "priority"
  | "tagsText"
  | "notes"
  | "taskStatus"
  | "ideaStatus"
  | "pinned"
  | "favorite"
  | "blockedUnit";

export interface CardDraftState {
  title: string;
  description: string;
  priority: CardPriority;
  tagsText: string;
  notes: string;
  taskStatus: TaskStatus;
  ideaStatus: IdeaStatus;
  pinned: boolean;
  favorite: boolean;
  blocked: boolean;
  blockerReason: string;
}

export function createInitialCardDraft(card: Card): CardDraftState {
  return {
    title: card.title,
    description: card.description,
    priority: card.priority,
    tagsText: card.tags.join(", "),
    notes: card.notes,
    taskStatus: card.taskStatus,
    ideaStatus: card.ideaStatus,
    pinned: card.pinned,
    favorite: card.favorite,
    blocked: card.blocked,
    blockerReason: card.blockerReason ?? "",
  };
}

/**
 * Sync untouched fields from a refreshed remote card while preserving any
 * fields the user has locally modified.
 */
export function mergeCardDraftWithRemote(
  draft: CardDraftState,
  remote: Card,
  dirtyFields: ReadonlySet<CardDraftField>,
): CardDraftState {
  return {
    title: dirtyFields.has("title") ? draft.title : remote.title,
    description: dirtyFields.has("description")
      ? draft.description
      : remote.description,
    priority: dirtyFields.has("priority") ? draft.priority : remote.priority,
    tagsText: dirtyFields.has("tagsText")
      ? draft.tagsText
      : remote.tags.join(", "),
    notes: dirtyFields.has("notes") ? draft.notes : remote.notes,
    taskStatus: dirtyFields.has("taskStatus")
      ? draft.taskStatus
      : remote.taskStatus,
    ideaStatus: dirtyFields.has("ideaStatus")
      ? draft.ideaStatus
      : remote.ideaStatus,
    pinned: dirtyFields.has("pinned") ? draft.pinned : remote.pinned,
    favorite: dirtyFields.has("favorite") ? draft.favorite : remote.favorite,
    blocked: dirtyFields.has("blockedUnit") ? draft.blocked : remote.blocked,
    blockerReason: dirtyFields.has("blockedUnit")
      ? draft.blockerReason
      : (remote.blockerReason ?? ""),
  };
}

/**
 * Build a partial `UpdateCardInput` containing only locally modified fields,
 * treating `blocked` and `blockerReason` as a single unit.
 */
export function buildPartialCardUpdate(
  card: Pick<Card, "id" | "type">,
  draft: CardDraftState,
  dirtyFields: ReadonlySet<CardDraftField>,
): UpdateCardInput | null {
  if (dirtyFields.size === 0) {
    return null;
  }
  const payload: UpdateCardInput = { cardId: card.id };
  let hasField = false;

  if (dirtyFields.has("title")) {
    const trimmedTitle = draft.title.trim();
    if (!trimmedTitle) {
      return null;
    }
    payload.title = trimmedTitle;
    hasField = true;
  }
  if (dirtyFields.has("description")) {
    payload.description = draft.description;
    hasField = true;
  }
  if (dirtyFields.has("priority")) {
    payload.priority = draft.priority;
    hasField = true;
  }
  if (dirtyFields.has("tagsText")) {
    payload.tags = draft.tagsText
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    hasField = true;
  }
  if (dirtyFields.has("notes")) {
    payload.notes = draft.notes;
    hasField = true;
  }
  if (card.type === "task" && dirtyFields.has("taskStatus")) {
    payload.taskStatus = draft.taskStatus;
    hasField = true;
  }
  if (card.type === "task" && dirtyFields.has("blockedUnit")) {
    payload.blocked = draft.blocked;
    payload.blockerReason = draft.blocked
      ? draft.blockerReason.trim() || null
      : null;
    hasField = true;
  }
  if (card.type === "idea" && dirtyFields.has("ideaStatus")) {
    payload.ideaStatus = draft.ideaStatus;
    hasField = true;
  }
  if (card.type !== "task" && dirtyFields.has("pinned")) {
    payload.pinned = draft.pinned;
    hasField = true;
  }
  if (card.type !== "task" && dirtyFields.has("favorite")) {
    payload.favorite = draft.favorite;
    hasField = true;
  }

  return hasField ? payload : null;
}

export interface CardModalProps {
  board: Board;
  card: Card;
  isBusy: boolean;
  isMutating: boolean;
  canMessage: boolean;
  errorMessage?: string | null;
  onClearError?: () => void;
  onClose: () => void;
  onSelectCard: (cardId: string) => void;
  onUpdateCard: (input: UpdateCardInput) => Promise<unknown>;
  onMoveCard: (cardId: string, targetColumnId: string) => Promise<unknown>;
  onDeleteCard: (cardId: string) => Promise<unknown>;
  onArchiveCard?: (cardId: string) => Promise<unknown>;
  onLinkCards: (sourceCardId: string, targetCardId: string) => Promise<unknown>;
  onSendMessage: (input: SendConversationMessageInput) => Promise<unknown>;
  onRetryInstruction: (
    instructionId: string,
    options?: { force?: boolean },
  ) => Promise<unknown>;
  onApproveAgentRun: (runId: string) => Promise<unknown>;
  onRequestAgentRunChanges: (input: RequestRunChangesInput) => Promise<unknown>;
  gitStatus?: GitWorkspaceStatus | null;
  onLinkGit?: (input: LinkGitToCardInput) => Promise<unknown>;
  onRunAction: (card: Card) => void;
  onOpenLinkedFile: (filePath: string) => void;
}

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
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [priority, setPriority] = useState<CardPriority>(card.priority);
  const [tagsText, setTagsText] = useState(card.tags.join(", "));
  const [notes, setNotes] = useState(card.notes);
  const [taskStatus, setTaskStatus] = useState<TaskStatus>(card.taskStatus);
  const [ideaStatus, setIdeaStatus] = useState<IdeaStatus>(card.ideaStatus);
  const [pinned, setPinned] = useState(card.pinned);
  const [favorite, setFavorite] = useState(card.favorite);
  const [blocked, setBlocked] = useState(card.blocked);
  const [blockerReason, setBlockerReason] = useState(card.blockerReason ?? "");
  const [dirtyFields, setDirtyFields] = useState<Set<CardDraftField>>(
    () => new Set(),
  );
  const markDirty = (field: CardDraftField) => {
    setDirtyFields((prev) => {
      if (prev.has(field)) return prev;
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };
  const lastCardIdRef = useRef(card.id);
  const [newCheckText, setNewCheckText] = useState("");
  const [newFileText, setNewFileText] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [linkTargetId, setLinkTargetId] = useState("");
  const [selectedCommitSha, setSelectedCommitSha] = useState("");
  const [chatText, setChatText] = useState("");
  const [changesRunId, setChangesRunId] = useState<string | null>(null);
  const [changesFeedback, setChangesFeedback] = useState("");

  useEffect(() => {
    const cardChanged = lastCardIdRef.current !== card.id;
    lastCardIdRef.current = card.id;
    if (cardChanged) {
      const initial = createInitialCardDraft(card);
      setTitle(initial.title);
      setDescription(initial.description);
      setPriority(initial.priority);
      setTagsText(initial.tagsText);
      setNotes(initial.notes);
      setTaskStatus(initial.taskStatus);
      setIdeaStatus(initial.ideaStatus);
      setPinned(initial.pinned);
      setFavorite(initial.favorite);
      setBlocked(initial.blocked);
      setBlockerReason(initial.blockerReason);
      setDirtyFields(new Set());
      return;
    }

    if (!dirtyFields.has("title")) setTitle(card.title);
    if (!dirtyFields.has("description")) setDescription(card.description);
    if (!dirtyFields.has("priority")) setPriority(card.priority);
    if (!dirtyFields.has("tagsText")) setTagsText(card.tags.join(", "));
    if (!dirtyFields.has("notes")) setNotes(card.notes);
    if (!dirtyFields.has("taskStatus")) setTaskStatus(card.taskStatus);
    if (!dirtyFields.has("ideaStatus")) setIdeaStatus(card.ideaStatus);
    if (!dirtyFields.has("pinned")) setPinned(card.pinned);
    if (!dirtyFields.has("favorite")) setFavorite(card.favorite);
    if (!dirtyFields.has("blockedUnit")) {
      setBlocked(card.blocked);
      setBlockerReason(card.blockerReason ?? "");
    }
  }, [
    card.id,
    card.updatedAt,
    card.title,
    card.description,
    card.priority,
    card.tags,
    card.notes,
    card.taskStatus,
    card.ideaStatus,
    card.pinned,
    card.favorite,
    card.blocked,
    card.blockerReason,
    dirtyFields,
  ]);

  useEffect(() => {
    setSelectedCommitSha("");
  }, [card.id]);

  const sortedColumns = useMemo(
    () => sortColumns(board.columns),
    [board.columns],
  );
  const column =
    sortedColumns.find((c) => c.id === card.columnId) ?? sortedColumns[0];
  const colorToken = column ? STAGE_COLORS[column.color] : STAGE_COLORS.blue;
  const cardRuns = board.actionHistory.filter((run) => run.cardId === card.id);

  const linkedCards = useMemo(() => {
    const idSet = new Set(card.linkedCardIds);
    return board.cards.filter((c) => idSet.has(c.id));
  }, [board.cards, card.linkedCardIds]);

  const linkableCards = useMemo(() => {
    const linkedSet = new Set(card.linkedCardIds);
    return board.cards.filter(
      (c) => c.id !== card.id && c.archivedAt === null && !linkedSet.has(c.id),
    );
  }, [board.cards, card.id, card.linkedCardIds]);

  const cardMessages = useMemo(
    () =>
      board.messages
        .filter((m) => m.cardId === card.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [board.messages, card.id],
  );

  const cardInstructions = useMemo(
    () =>
      board.pendingInstructions
        .filter((ins) => ins.taskId === card.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [board.pendingInstructions, card.id],
  );

  const retryDeadlines = useMemo(
    () => cardInstructions.map((ins) => ins.nextRetryAt),
    [cardInstructions],
  );
  const nowMs = useDeadlineClock(retryDeadlines);

  const agentRuns = useMemo(
    () =>
      board.agentRuns
        .filter((run) => run.taskId === card.id)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    [board.agentRuns, card.id],
  );

  const handleLinkSelectedCard = async () => {
    if (!linkTargetId) return;
    const res = await onLinkCards(card.id, linkTargetId);
    if (res) {
      setLinkTargetId("");
    }
  };

  const handleSendCardMessage = async (e: FormEvent) => {
    e.preventDefault();
    const content = chatText.trim();
    if (!content) return;
    const res = await onSendMessage({
      cardId: card.id,
      conversationId: `card:${card.id}`,
      content,
      dispatchToAgent: true,
    });
    if (res) {
      setChatText("");
    }
  };

  const handleSubmitChanges = async (
    runId: string,
    conversationId: string | null,
  ) => {
    const feedback = changesFeedback.trim();
    if (!feedback) return;
    const res = await onRequestAgentRunChanges({
      runId,
      taskId: card.id,
      conversationId,
      feedback,
    });
    if (res) {
      setChangesRunId(null);
      setChangesFeedback("");
    }
  };

  const handleSaveDetails = async (e: FormEvent) => {
    e.preventDefault();
    const payload = buildPartialCardUpdate(
      card,
      {
        title,
        description,
        priority,
        tagsText,
        notes,
        taskStatus,
        ideaStatus,
        pinned,
        favorite,
        blocked,
        blockerReason,
      },
      dirtyFields,
    );
    if (!payload) return;
    const res = await onUpdateCard(payload);
    if (res) {
      setDirtyFields(new Set());
    }
  };

  const handleToggleChecklist = async (itemId: string) => {
    const nextChecklist = card.checklist.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item,
    );
    await onUpdateCard({ cardId: card.id, checklist: nextChecklist });
  };

  const handleAddChecklist = async () => {
    const trimmed = newCheckText.trim();
    if (!trimmed) return;
    const nextItem: ChecklistItem = {
      id: `chk-${Date.now().toString(36)}`,
      text: trimmed,
      done: false,
    };
    const res = await onUpdateCard({
      cardId: card.id,
      checklist: [...card.checklist, nextItem],
    });
    if (res) {
      setNewCheckText("");
    }
  };

  const handleRemoveChecklist = async (itemId: string) => {
    await onUpdateCard({
      cardId: card.id,
      checklist: card.checklist.filter((item) => item.id !== itemId),
    });
  };

  const handleAddLinkedFile = async () => {
    const trimmed = newFileText.trim();
    if (!trimmed) return;
    if (card.linkedFiles.includes(trimmed)) {
      setNewFileText("");
      return;
    }
    const res = await onUpdateCard({
      cardId: card.id,
      linkedFiles: [...card.linkedFiles, trimmed],
    });
    if (res) {
      setNewFileText("");
    }
  };

  const handleRemoveLinkedFile = async (filePath: string) => {
    await onUpdateCard({
      cardId: card.id,
      linkedFiles: card.linkedFiles.filter((f) => f !== filePath),
    });
  };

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
          {errorMessage && (
            <div className="kg-error-banner">
              <span>{errorMessage}</span>
              {onClearError && (
                <button
                  type="button"
                  className="kg-btn kg-btn-sm"
                  onClick={onClearError}
                >
                  Dismiss
                </button>
              )}
            </div>
          )}
          <form
            id="kg-card-edit-form"
            onSubmit={(e) => void handleSaveDetails(e)}
            className="kg-section"
          >
            <label className="kg-field">
              <span className="kg-label">Title</span>
              <input
                className="kg-input"
                required
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  markDirty("title");
                }}
              />
            </label>

            <label className="kg-field">
              <span className="kg-label">Description</span>
              <textarea
                className="kg-textarea"
                rows={3}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  markDirty("description");
                }}
              />
            </label>

            <div className="kg-grid-2">
              {card.type === "task" && (
                <label className="kg-field">
                  <span className="kg-label">Pipeline stage</span>
                  <select
                    className="kg-form-select"
                    value={card.columnId}
                    onChange={(e) => void onMoveCard(card.id, e.target.value)}
                  >
                    {sortedColumns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {card.type === "idea" && (
                <label className="kg-field">
                  <span className="kg-label">Idea status</span>
                  <select
                    className="kg-form-select"
                    value={ideaStatus}
                    onChange={(e) => {
                      setIdeaStatus(e.target.value as IdeaStatus);
                      markDirty("ideaStatus");
                    }}
                  >
                    <option value="inbox">Inbox</option>
                    <option value="exploring">Exploring</option>
                    <option value="planned">Planned</option>
                    <option value="converted">Converted</option>
                    <option value="archived">Archived</option>
                  </select>
                </label>
              )}

              <label className="kg-field">
                <span className="kg-label">Priority</span>
                <select
                  className="kg-form-select"
                  value={priority}
                  onChange={(e) => {
                    setPriority(e.target.value as CardPriority);
                    markDirty("priority");
                  }}
                >
                  {(["critical", "high", "medium", "low"] as const).map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_TOKENS[p].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {card.type !== "task" && (
              <div className="kg-card-badges">
                <label className="kg-check-inline">
                  <input
                    type="checkbox"
                    checked={pinned}
                    onChange={(e) => {
                      setPinned(e.target.checked);
                      markDirty("pinned");
                    }}
                  />
                  <span>Pinned</span>
                </label>
                <label className="kg-check-inline">
                  <input
                    type="checkbox"
                    checked={favorite}
                    onChange={(e) => {
                      setFavorite(e.target.checked);
                      markDirty("favorite");
                    }}
                  />
                  <span>Favorite</span>
                </label>
              </div>
            )}

            <label className="kg-field">
              <span className="kg-label">Tags (comma separated)</span>
              <input
                className="kg-input"
                placeholder="ui, mcp, refactor"
                value={tagsText}
                onChange={(e) => {
                  setTagsText(e.target.value);
                  markDirty("tagsText");
                }}
              />
            </label>

            {card.type === "task" && (
              <div className="kg-grid-2">
                <label className="kg-field">
                  <span className="kg-label">Task status</span>
                  <select
                    className="kg-form-select"
                    value={taskStatus}
                    onChange={(e) => {
                      setTaskStatus(e.target.value as TaskStatus);
                      markDirty("taskStatus");
                    }}
                  >
                    <option value="todo">To do</option>
                    <option value="preparing">Preparing</option>
                    <option value="in_progress">In progress</option>
                    <option value="review">Review</option>
                    <option value="done">Done</option>
                  </select>
                </label>

                <div className="kg-field">
                  <span className="kg-label">Blocker</span>
                  <label className="kg-checklist-label">
                    <input
                      type="checkbox"
                      checked={blocked}
                      onChange={(e) => {
                        setBlocked(e.target.checked);
                        markDirty("blockedUnit");
                      }}
                    />
                    <span>Task is blocked</span>
                  </label>
                </div>
              </div>
            )}

            {card.type === "task" && blocked && (
              <label className="kg-field">
                <span className="kg-label">Blocker reason</span>
                <input
                  className="kg-input"
                  placeholder="Describe why this task is blocked..."
                  value={blockerReason}
                  onChange={(e) => {
                    setBlockerReason(e.target.value);
                    markDirty("blockedUnit");
                  }}
                />
              </label>
            )}

            <label className="kg-field">
              <span className="kg-label">Notes & acceptance criteria</span>
              <textarea
                className="kg-textarea"
                rows={3}
                placeholder="Implementation notes, edge cases, UAT remarks..."
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  markDirty("notes");
                }}
              />
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="submit"
                className="kg-btn kg-btn-primary kg-btn-sm"
                disabled={isMutating}
              >
                Save changes
              </button>
            </div>
          </form>

          {/* Checklist */}
          <div className="kg-section">
            <span className="kg-label">
              Checklist ({card.checklist.filter((i) => i.done).length}/
              {card.checklist.length})
            </span>
            {card.checklist.map((item) => (
              <div key={item.id} className="kg-checklist-item">
                <label className="kg-checklist-label">
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() => void handleToggleChecklist(item.id)}
                  />
                  <span className={item.done ? "kg-checklist-done" : undefined}>
                    {item.text}
                  </span>
                </label>
                <button
                  type="button"
                  className="kg-btn kg-btn-sm kg-btn-icon"
                  title="Remove item"
                  onClick={() => void handleRemoveChecklist(item.id)}
                >
                  ✕
                </button>
              </div>
            ))}
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="kg-input"
                placeholder="Add checklist item..."
                value={newCheckText}
                onChange={(e) => setNewCheckText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleAddChecklist();
                  }
                }}
              />
              <button
                type="button"
                className="kg-btn"
                onClick={() => void handleAddChecklist()}
              >
                Add
              </button>
            </div>
          </div>

          {/* Linked Workspace Files */}
          <div className="kg-section">
            <span className="kg-label">
              Linked files (click to open in Antigravity side pane)
            </span>
            {card.linkedFiles.length > 0 && (
              <div className="kg-card-badges">
                {card.linkedFiles.map((filePath) => (
                  <span key={filePath} className="chip chip-cyan chip-mono">
                    <button
                      type="button"
                      onClick={() => onOpenLinkedFile(filePath)}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "inherit",
                        font: "inherit",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      📄 {filePath}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemoveLinkedFile(filePath)}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "inherit",
                        cursor: "pointer",
                        padding: "0 0 0 4px",
                        opacity: 0.7,
                      }}
                      title="Unlink file"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="kg-input kg-input-mono"
                placeholder="e.g. src/server/store.ts"
                value={newFileText}
                onChange={(e) => setNewFileText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleAddLinkedFile();
                  }
                }}
              />
              <button
                type="button"
                className="kg-btn"
                onClick={() => void handleAddLinkedFile()}
              >
                Link
              </button>
            </div>
          </div>

          {/* Git Context (Branch, Commits & Modified Files) */}
          {card.type === "task" && (
            <div className="kg-section">
              <div className="kg-section-head">
                <span className="kg-label">
                  Git context ({card.gitCommits.length} commit
                  {card.gitCommits.length === 1 ? "" : "s"})
                </span>
                {onLinkGit && gitStatus?.available && (
                  <div className="kg-card-moves">
                    {gitStatus.branch &&
                      gitStatus.branch !== "HEAD (detached)" &&
                      card.gitBranch !== gitStatus.branch && (
                        <button
                          type="button"
                          className="kg-btn kg-btn-sm"
                          disabled={isMutating}
                          onClick={() =>
                            void onLinkGit({
                              cardId: card.id,
                              linkCurrentBranch: true,
                              expectedBranch: gitStatus.branch,
                              expectedWorkspacePath: gitStatus.workspacePath,
                            })
                          }
                        >
                          🌿 Link {gitStatus.branch}
                        </button>
                      )}
                    {gitStatus.modifiedFiles.some(
                      (mod) => !card.linkedFiles.includes(mod.path),
                    ) && (
                      <button
                        type="button"
                        className="kg-btn kg-btn-sm"
                        disabled={isMutating}
                        onClick={() =>
                          void onLinkGit({
                            cardId: card.id,
                            linkModifiedFiles: true,
                          })
                        }
                      >
                        + Modified files (
                        {
                          gitStatus.modifiedFiles.filter(
                            (mod) => !card.linkedFiles.includes(mod.path),
                          ).length
                        }
                        )
                      </button>
                    )}
                  </div>
                )}
              </div>

              {card.gitBranch ? (
                <div className="kg-card-badges">
                  <span className="chip chip-cyan chip-mono">
                    🌿 {card.gitBranch}
                    {onLinkGit && (
                      <button
                        type="button"
                        className="kg-chip-remove"
                        disabled={isMutating}
                        onClick={() =>
                          void onLinkGit({
                            cardId: card.id,
                            branch: null,
                          })
                        }
                        aria-label={`Unlink branch ${card.gitBranch}`}
                        title="Unlink branch"
                      >
                        ×
                      </button>
                    )}
                  </span>
                </div>
              ) : (
                <span className="kg-section-meta">
                  No Git branch linked to this task yet.
                </span>
              )}

              {card.gitCommits.length > 0 && (
                <div className="kg-list">
                  {card.gitCommits.map((commit) => (
                    <div key={commit.sha} className="kg-git-commit-row">
                      <span className="kg-git-commit-main">
                        <span className="chip chip-mono chip-slate">
                          {commit.shortSha}
                        </span>
                        <span className="kg-git-subject">{commit.subject}</span>
                      </span>
                      <span className="kg-git-commit-meta">
                        <span className="kg-section-meta">
                          {commit.author ? `${commit.author} · ` : ""}
                          {formatRelativeTime(commit.committedAt)}
                        </span>
                        {onLinkGit && (
                          <button
                            type="button"
                            className="kg-chip-remove"
                            disabled={isMutating}
                            onClick={() =>
                              void onLinkGit({
                                cardId: card.id,
                                removeCommitShas: [commit.sha],
                              })
                            }
                            aria-label={`Unlink commit ${commit.shortSha}`}
                            title="Unlink commit"
                          >
                            ×
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {onLinkGit &&
                gitStatus?.available &&
                gitStatus.recentCommits.some(
                  (c) =>
                    !card.gitCommits.some((linked) => linked.sha === c.sha),
                ) && (
                  <div style={{ display: "flex", gap: 6 }}>
                    <select
                      className="kg-form-select"
                      aria-label="Select commit to link"
                      value={selectedCommitSha}
                      onChange={(e) => setSelectedCommitSha(e.target.value)}
                    >
                      <option value="">Link recent commit…</option>
                      {gitStatus.recentCommits
                        .filter(
                          (c) =>
                            !card.gitCommits.some(
                              (linked) => linked.sha === c.sha,
                            ),
                        )
                        .map((commit) => (
                          <option key={commit.sha} value={commit.sha}>
                            {commit.shortSha} — {commit.subject}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="kg-btn kg-btn-sm"
                      disabled={isMutating || !selectedCommitSha}
                      onClick={() => {
                        if (!selectedCommitSha) return;
                        const sha = selectedCommitSha;
                        setSelectedCommitSha("");
                        void onLinkGit({
                          cardId: card.id,
                          commitShas: [sha],
                        });
                      }}
                    >
                      Link commit
                    </button>
                  </div>
                )}
            </div>
          )}

          {/* Linked ideas / notes / tasks */}
          <div className="kg-section">
            <span className="kg-label">
              Linked ideas, notes &amp; tasks ({linkedCards.length})
            </span>
            {linkedCards.length === 0 ? (
              <span className="kg-section-meta">
                No linked cards yet. Connect related ideas, notes, or tasks.
              </span>
            ) : (
              <div className="kg-card-badges">
                {linkedCards.map((linked) => (
                  <button
                    key={linked.id}
                    type="button"
                    className="kg-btn kg-btn-sm"
                    onClick={() => onSelectCard(linked.id)}
                  >
                    <span className="chip chip-mono chip-slate">
                      {linked.type}
                    </span>
                    <span>
                      {linked.id}: {linked.title}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {linkableCards.length > 0 && (
              <div style={{ display: "flex", gap: 6 }}>
                <select
                  className="kg-form-select"
                  aria-label="Select card to link"
                  value={linkTargetId}
                  onChange={(e) => setLinkTargetId(e.target.value)}
                >
                  <option value="">Link another card…</option>
                  {linkableCards.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      [{cand.type}] {cand.id} — {cand.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="kg-btn kg-btn-sm"
                  disabled={isMutating || !linkTargetId}
                  onClick={() => void handleLinkSelectedCard()}
                >
                  Link card
                </button>
              </div>
            )}
          </div>

          {/* AgentRun timeline & review */}
          {(card.type === "task" || agentRuns.length > 0) && (
            <div className="kg-section">
              <div className="kg-section-head">
                <span className="kg-label">
                  Agent execution runs ({agentRuns.length})
                </span>
                <span className="kg-section-meta">
                  Approving a run does not auto-complete the task
                </span>
              </div>
              {agentRuns.length === 0 ? (
                <span className="kg-section-meta">
                  No agent runs recorded for this task yet.
                </span>
              ) : (
                <div className="kg-list">
                  {agentRuns.map((run) => {
                    const badge = AGENT_RUN_BADGE[run.status];
                    const isRequestingChanges = changesRunId === run.id;
                    return (
                      <div key={run.id} className="kg-glass kg-run-card">
                        <div className="kg-card-top">
                          <div className="kg-card-badges">
                            <span className={`chip ${badge.chipClass}`}>
                              {badge.label}
                            </span>
                            <span className="chip chip-mono chip-slate">
                              {run.id}
                            </span>
                            {run.gitBranch && (
                              <span className="chip chip-cyan chip-mono">
                                🌿 {run.gitBranch}
                              </span>
                            )}
                            {run.gitCommitSha && (
                              <span className="chip chip-slate chip-mono">
                                {run.gitCommitSha.slice(0, 7)}
                              </span>
                            )}
                            <span className="kg-section-meta">
                              Started {formatRelativeTime(run.startedAt)}
                              {run.completedAt
                                ? ` · Finished ${formatRelativeTime(run.completedAt)}`
                                : ""}
                            </span>
                          </div>
                          {run.status === "awaiting_review" && (
                            <div className="kg-card-moves">
                              {board.messages.some((m) =>
                                m.content.includes(
                                  `[Changes requested on run ${run.id}]`,
                                ),
                              ) && (
                                <span className="chip chip-amber">
                                  Changes requested
                                </span>
                              )}
                              <button
                                type="button"
                                className="kg-btn kg-btn-primary kg-btn-sm"
                                disabled={isMutating}
                                onClick={() => void onApproveAgentRun(run.id)}
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                className="kg-btn kg-btn-sm"
                                disabled={isMutating}
                                onClick={() => {
                                  if (isRequestingChanges) {
                                    setChangesRunId(null);
                                    setChangesFeedback("");
                                  } else {
                                    setChangesRunId(run.id);
                                    setChangesFeedback("");
                                  }
                                }}
                              >
                                {isRequestingChanges
                                  ? "Cancel"
                                  : "Request changes"}
                              </button>
                            </div>
                          )}
                        </div>
                        {run.summary && (
                          <p className="kg-run-summary">{run.summary}</p>
                        )}
                        {run.result && (
                          <div className="kg-section-meta">
                            <strong>Result:</strong> {run.result}
                          </div>
                        )}
                        {run.blockerReason && (
                          <div className="kg-inline-error">
                            <strong>Blocker:</strong> {run.blockerReason}
                          </div>
                        )}
                        {run.error && (
                          <div className="kg-inline-error">
                            <strong>Error:</strong> {run.error}
                          </div>
                        )}
                        {run.touchedFiles.length > 0 && (
                          <div
                            className="kg-card-badges"
                            style={{ marginTop: 6 }}
                          >
                            {run.touchedFiles.map((filePath) => (
                              <button
                                key={filePath}
                                type="button"
                                className="kg-link-btn"
                                onClick={() => onOpenLinkedFile(filePath)}
                              >
                                {filePath}
                              </button>
                            ))}
                          </div>
                        )}
                        {isRequestingChanges && (
                          <div
                            className="kg-convert-form"
                            style={{ marginTop: 8 }}
                          >
                            <textarea
                              className="kg-textarea"
                              rows={2}
                              value={changesFeedback}
                              onChange={(e) =>
                                setChangesFeedback(e.target.value)
                              }
                              placeholder="Describe the changes needed…"
                            />
                            <button
                              type="button"
                              className="kg-btn kg-btn-primary kg-btn-sm"
                              disabled={isMutating || !changesFeedback.trim()}
                              onClick={() =>
                                void handleSubmitChanges(
                                  run.id,
                                  run.conversationId,
                                )
                              }
                            >
                              Send change request
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Contextual conversation */}
          <div className="kg-section">
            <div className="kg-section-head">
              <span className="kg-label">
                Contextual conversation ({cardMessages.length})
              </span>
              {cardInstructions.length > 0 && (
                <span className="kg-section-meta">
                  {cardInstructions.length} queued/tracked instruction
                  {cardInstructions.length === 1 ? "" : "s"}
                </span>
              )}
            </div>

            {cardMessages.length === 0 ? (
              <span className="kg-section-meta">
                No messages on this card yet. Send a message below to discuss
                with the agent.
              </span>
            ) : (
              <div className="kg-message-list kg-message-list-compact">
                {cardMessages.map((msg) => {
                  const badge = AUTHOR_BADGE[msg.authorType];
                  return (
                    <div
                      key={msg.id}
                      className={`kg-message kg-message-${msg.authorType}`}
                    >
                      <div className="kg-message-meta">
                        <span className={`chip ${badge.chipClass}`}>
                          {badge.label}
                        </span>
                        <span className="kg-muted">
                          {formatRelativeTime(msg.createdAt)}
                        </span>
                      </div>
                      <div className="kg-message-body">{msg.content}</div>
                    </div>
                  );
                })}
              </div>
            )}

            {cardInstructions.length > 0 && (
              <div className="kg-list" style={{ marginTop: 6 }}>
                {cardInstructions.slice(0, 4).map((ins) => {
                  const badge = INSTRUCTION_BADGE[ins.status];
                  const cooldown = formatRetryCooldown(ins.nextRetryAt, nowMs);
                  return (
                    <div key={ins.id} className="kg-glass kg-instruction-mini">
                      <span className={`chip ${badge.chipClass}`}>
                        {badge.label}
                      </span>
                      <span className="kg-instruction-mini-text">
                        {ins.content}
                        {ins.nextRetryAt ? ` (${cooldown.label})` : ""}
                      </span>
                      {(ins.status === "queued" || ins.status === "failed") && (
                        <>
                          <button
                            type="button"
                            className="kg-btn kg-btn-sm"
                            disabled={isMutating}
                            onClick={() => void onRetryInstruction(ins.id)}
                          >
                            Retry
                          </button>
                          {cooldown.isCoolingDown && (
                            <button
                              type="button"
                              className="kg-btn kg-btn-sm"
                              disabled={isMutating}
                              onClick={() =>
                                void onRetryInstruction(ins.id, { force: true })
                              }
                            >
                              Force retry
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <form
              className="kg-composer"
              style={{ marginTop: 8 }}
              onSubmit={(e) => void handleSendCardMessage(e)}
            >
              <textarea
                className="kg-textarea"
                rows={2}
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder={
                  canMessage
                    ? `Message the agent about ${card.id}…`
                    : `Queue an instruction for ${card.id} (agent offline — will stay Queued)…`
                }
                disabled={isMutating}
              />
              <div className="kg-composer-footer">
                <span className="kg-section-meta">
                  {canMessage
                    ? "Saves to history & dispatches with card + approved decision context."
                    : "Agent unavailable — saves to history & queues instruction for MCP fetch."}
                </span>
                <button
                  type="submit"
                  className="kg-btn kg-btn-primary kg-btn-sm"
                  disabled={isMutating || !chatText.trim()}
                >
                  Send message
                </button>
              </div>
            </form>
          </div>

          {/* Per-card action history */}
          <div className="kg-section">
            <span className="kg-label">Action history ({cardRuns.length})</span>
            {cardRuns.length === 0 ? (
              <span className="kg-section-meta">
                No actions executed on this card yet.
              </span>
            ) : (
              cardRuns.slice(0, 6).map((run) => (
                <div key={run.id} className="kg-glass" style={{ padding: 9 }}>
                  <div className="kg-section-head">
                    <span style={{ fontSize: 12, fontWeight: 600 }}>
                      {run.columnTitle} · {run.actionLabel}
                    </span>
                    <span className="kg-section-meta">
                      {formatRelativeTime(run.executedAt)}
                    </span>
                  </div>
                  <div className="kg-section-meta" style={{ marginTop: 3 }}>
                    {run.summary}
                  </div>
                </div>
              ))
            )}
          </div>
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
