import { useState, type CSSProperties, type FormEvent } from "react";
import type {
  Board,
  Card,
  CardPriority,
  ChecklistItem,
} from "../../shared/types.js";
import { formatRelativeTime, PRIORITY_TOKENS, STAGE_COLORS } from "../theme.js";

export interface CardModalProps {
  board: Board;
  card: Card;
  isBusy: boolean;
  errorMessage?: string | null;
  onClearError?: () => void;
  onClose: () => void;
  onUpdateCard: (input: {
    cardId: string;
    title?: string;
    description?: string;
    priority?: CardPriority;
    tags?: string[];
    linkedFiles?: string[];
    checklist?: ChecklistItem[];
    notes?: string;
  }) => Promise<unknown>;
  onMoveCard: (cardId: string, targetColumnId: string) => Promise<unknown>;
  onDeleteCard: (cardId: string) => Promise<unknown>;
  onRunAction: (card: Card) => void;
  onOpenLinkedFile: (filePath: string) => void;
}

export function CardModal({
  board,
  card,
  isBusy,
  errorMessage,
  onClearError,
  onClose,
  onUpdateCard,
  onMoveCard,
  onDeleteCard,
  onRunAction,
  onOpenLinkedFile,
}: CardModalProps) {
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [priority, setPriority] = useState<CardPriority>(card.priority);
  const [tagsText, setTagsText] = useState(card.tags.join(", "));
  const [notes, setNotes] = useState(card.notes);
  const [newCheckText, setNewCheckText] = useState("");
  const [newFileText, setNewFileText] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const sortedColumns = [...board.columns].sort((a, b) => a.order - b.order);
  const column =
    sortedColumns.find((c) => c.id === card.columnId) ?? sortedColumns[0];
  const colorToken = column ? STAGE_COLORS[column.color] : STAGE_COLORS.blue;
  const cardRuns = board.actionHistory.filter((run) => run.cardId === card.id);

  const handleSaveDetails = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;
    const tags = tagsText
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    await onUpdateCard({
      cardId: card.id,
      title: trimmedTitle,
      description,
      priority,
      tags,
      notes,
    });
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
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>

            <label className="kg-field">
              <span className="kg-label">Description</span>
              <textarea
                className="kg-textarea"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>

            <div className="kg-grid-2">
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

              <label className="kg-field">
                <span className="kg-label">Priority</span>
                <select
                  className="kg-form-select"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as CardPriority)}
                >
                  {(["critical", "high", "medium", "low"] as const).map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_TOKENS[p].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="kg-field">
              <span className="kg-label">Tags (comma separated)</span>
              <input
                className="kg-input"
                placeholder="ui, mcp, refactor"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
              />
            </label>

            <label className="kg-field">
              <span className="kg-label">Notes & acceptance criteria</span>
              <textarea
                className="kg-textarea"
                rows={3}
                placeholder="Implementation notes, edge cases, UAT remarks..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" className="kg-btn kg-btn-primary kg-btn-sm">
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
          {confirmDelete ? (
            <div className="kg-card-badges">
              <button
                type="button"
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
                className="kg-btn kg-btn-sm"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="kg-btn kg-btn-danger kg-btn-sm"
              onClick={() => setConfirmDelete(true)}
            >
              Delete card
            </button>
          )}

          {column?.action && (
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
