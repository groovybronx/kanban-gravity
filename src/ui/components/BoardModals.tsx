import { useState, type FormEvent } from "react";
import { sortColumns } from "../../shared/defaults.js";
import type { Board, CardPriority, CardType } from "../../shared/types.js";
import type { CreateCardInput } from "../hooks/useKanbanApp.js";

export interface NewCardModalProps {
  board: Board;
  defaultColumnId?: string;
  defaultType?: CardType;
  errorMessage?: string | null;
  onClearError?: () => void;
  onClose: () => void;
  onCreateCard: (input: CreateCardInput) => Promise<unknown>;
}

const CARD_TYPE_OPTIONS: ReadonlyArray<{ type: CardType; label: string }> = [
  { type: "idea", label: "💡 Idea" },
  { type: "note", label: "📝 Note" },
  { type: "task", label: "✅ Task" },
];

function ModalErrorBanner({
  errorMessage,
  onClearError,
}: {
  errorMessage?: string | null;
  onClearError?: () => void;
}) {
  if (!errorMessage) return null;
  return (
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
  );
}

export function NewCardModal({
  board,
  defaultColumnId,
  defaultType,
  errorMessage,
  onClearError,
  onClose,
  onCreateCard,
}: NewCardModalProps) {
  const sortedColumns = sortColumns(board.columns);
  const [cardType, setCardType] = useState<CardType>(
    defaultType ?? (defaultColumnId ? "task" : "idea"),
  );
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [columnId, setColumnId] = useState(
    defaultColumnId ?? sortedColumns[0]?.id ?? "backlog",
  );
  const [priority, setPriority] = useState<CardPriority>("medium");
  const [tagsText, setTagsText] = useState("");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    const tags = tagsText
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const res = await onCreateCard({
      type: cardType,
      ...(cardType === "task" ? { columnId } : {}),
      title: trimmed,
      description: description.trim(),
      priority,
      tags,
    });
    if (res) {
      onClose();
    }
  };

  return (
    <div className="kg-modal-backdrop" onClick={onClose}>
      <div
        className="kg-modal"
        style={{ maxWidth: 460 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kg-modal-header">
          <strong style={{ fontSize: 14 }}>New card</strong>
          <button
            type="button"
            className="kg-btn kg-btn-sm kg-btn-icon"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="kg-modal-body">
            <ModalErrorBanner
              errorMessage={errorMessage}
              onClearError={onClearError}
            />
            <div
              className="kg-type-switch"
              role="tablist"
              aria-label="Card type"
            >
              {CARD_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.type}
                  type="button"
                  role="tab"
                  aria-selected={cardType === opt.type}
                  className={`kg-btn kg-btn-sm ${cardType === opt.type ? "kg-btn-primary" : ""}`}
                  onClick={() => setCardType(opt.type)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <label className="kg-field">
              <span className="kg-label">Title</span>
              <input
                className="kg-input"
                autoFocus
                required
                placeholder={
                  cardType === "note"
                    ? "e.g. API rate limits discovered during testing"
                    : cardType === "idea"
                      ? "e.g. Offline sync for mobile clients"
                      : "e.g. Add OAuth token refresh retry logic"
                }
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>

            <label className="kg-field">
              <span className="kg-label">
                Description & acceptance criteria
              </span>
              <textarea
                className="kg-textarea"
                rows={3}
                placeholder="Scope, goals, constraints..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>

            <div className="kg-grid-2">
              {cardType === "task" && (
                <label className="kg-field">
                  <span className="kg-label">Initial stage</span>
                  <select
                    className="kg-form-select"
                    value={columnId}
                    onChange={(e) => setColumnId(e.target.value)}
                  >
                    {sortedColumns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="kg-field">
                <span className="kg-label">Priority</span>
                <select
                  className="kg-form-select"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as CardPriority)}
                >
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                  <option value="low">Low</option>
                </select>
              </label>
            </div>

            <label className="kg-field">
              <span className="kg-label">Tags (comma separated)</span>
              <input
                className="kg-input"
                placeholder="feature, backend, ux"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
              />
            </label>
          </div>

          <div className="kg-modal-footer">
            <button type="button" className="kg-btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="kg-btn kg-btn-primary">
              + Create {cardType}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface BoardSettingsModalProps {
  board: Board;
  totalBoards: number;
  errorMessage?: string | null;
  onClearError?: () => void;
  onClose: () => void;
  onUpdateBoard: (input: {
    boardId: string;
    name?: string;
    description?: string;
    workspacePath?: string | null;
    keyPrefix?: string;
  }) => Promise<unknown>;
  onCreateBoard: (input: {
    name: string;
    description?: string;
    workspacePath?: string | null;
    keyPrefix?: string;
    preset?: "simple" | "advanced";
  }) => Promise<unknown>;
  onDeleteBoard: (boardId: string) => Promise<unknown>;
}

export function BoardSettingsModal({
  board,
  totalBoards,
  errorMessage,
  onClearError,
  onClose,
  onUpdateBoard,
  onCreateBoard,
  onDeleteBoard,
}: BoardSettingsModalProps) {
  const [mode, setMode] = useState<"edit" | "create">("edit");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Edit state
  const [name, setName] = useState(board.name);
  const [description, setDescription] = useState(board.description);
  const [workspacePath, setWorkspacePath] = useState(board.workspacePath ?? "");
  const [keyPrefix, setKeyPrefix] = useState(board.keyPrefix);

  // Create state
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newWorkspace, setNewWorkspace] = useState("");
  const [newPrefix, setNewPrefix] = useState("");
  const [newPreset, setNewPreset] = useState<"simple" | "advanced">("advanced");

  const handleSaveBoard = async (e: FormEvent) => {
    e.preventDefault();
    const res = await onUpdateBoard({
      boardId: board.id,
      name: name.trim(),
      description: description.trim(),
      workspacePath: workspacePath.trim() || null,
      keyPrefix: keyPrefix.trim().toUpperCase(),
    });
    if (res) onClose();
  };

  const handleCreateBoard = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const res = await onCreateBoard({
      name: newName.trim(),
      description: newDesc.trim(),
      workspacePath: newWorkspace.trim() || null,
      keyPrefix: newPrefix.trim() ? newPrefix.trim().toUpperCase() : undefined,
      preset: newPreset,
    });
    if (res) onClose();
  };

  return (
    <div className="kg-modal-backdrop" onClick={onClose}>
      <div
        className="kg-modal"
        style={{ maxWidth: 480 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kg-modal-header">
          <div className="kg-card-badges">
            <button
              type="button"
              className={`kg-btn kg-btn-sm ${mode === "edit" ? "kg-btn-primary" : ""}`}
              onClick={() => {
                setMode("edit");
                setConfirmDelete(false);
              }}
            >
              Current board
            </button>
            <button
              type="button"
              className={`kg-btn kg-btn-sm ${mode === "create" ? "kg-btn-primary" : ""}`}
              onClick={() => {
                setMode("create");
                setConfirmDelete(false);
              }}
            >
              + New board
            </button>
          </div>
          <button
            type="button"
            className="kg-btn kg-btn-sm kg-btn-icon"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {mode === "edit" ? (
          <form onSubmit={(e) => void handleSaveBoard(e)}>
            <div className="kg-modal-body">
              <ModalErrorBanner
                errorMessage={errorMessage}
                onClearError={onClearError}
              />
              <div className="kg-grid-2">
                <label className="kg-field">
                  <span className="kg-label">Board name</span>
                  <input
                    className="kg-input"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label className="kg-field">
                  <span className="kg-label">Card ID prefix</span>
                  <input
                    className="kg-input kg-input-mono"
                    maxLength={8}
                    required
                    value={keyPrefix}
                    onChange={(e) => setKeyPrefix(e.target.value)}
                  />
                </label>
              </div>

              <label className="kg-field">
                <span className="kg-label">Workflow preset</span>
                <select
                  className="kg-form-select"
                  value={newPreset}
                  onChange={(e) =>
                    setNewPreset(e.target.value as "simple" | "advanced")
                  }
                >
                  <option value="advanced">
                    Advanced (7 stages: Backlog, Plan, Develop, Test, UAT,
                    Deploy, Complete)
                  </option>
                  <option value="simple">
                    Simple (4 stages: Backlog, In Progress, Review, Done)
                  </option>
                </select>
              </label>

              <label className="kg-field">
                <span className="kg-label">Description</span>
                <textarea
                  className="kg-textarea"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>

              <label className="kg-field">
                <span className="kg-label">
                  Linked workspace directory (required for Shell actions &
                  relative file links)
                </span>
                <input
                  className="kg-input kg-input-mono"
                  placeholder="/path/to/your/project"
                  value={workspacePath}
                  onChange={(e) => setWorkspacePath(e.target.value)}
                />
              </label>
            </div>

            <div className="kg-modal-footer">
              {confirmDelete ? (
                <div className="kg-card-badges">
                  <button
                    type="button"
                    className="kg-btn kg-btn-danger kg-btn-sm"
                    disabled={totalBoards <= 1}
                    onClick={async () => {
                      const res = await onDeleteBoard(board.id);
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
                  disabled={totalBoards <= 1}
                  title={
                    totalBoards <= 1
                      ? "Cannot delete the last remaining board"
                      : "Delete board"
                  }
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete board
                </button>
              )}
              <button type="submit" className="kg-btn kg-btn-primary">
                Save board
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleCreateBoard(e)}>
            <div className="kg-modal-body">
              <ModalErrorBanner
                errorMessage={errorMessage}
                onClearError={onClearError}
              />
              <div className="kg-grid-2">
                <label className="kg-field">
                  <span className="kg-label">New board name</span>
                  <input
                    className="kg-input"
                    autoFocus
                    required
                    placeholder="e.g. Mobile App v2"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>
                <label className="kg-field">
                  <span className="kg-label">Prefix (optional)</span>
                  <input
                    className="kg-input kg-input-mono"
                    maxLength={8}
                    placeholder="MOB"
                    value={newPrefix}
                    onChange={(e) => setNewPrefix(e.target.value)}
                  />
                </label>
              </div>

              <label className="kg-field">
                <span className="kg-label">Workflow preset</span>
                <select
                  className="kg-form-select"
                  value={newPreset}
                  onChange={(e) =>
                    setNewPreset(e.target.value as "simple" | "advanced")
                  }
                >
                  <option value="advanced">
                    Advanced (7 stages: Backlog, Plan, Develop, Test, UAT,
                    Deploy, Complete)
                  </option>
                  <option value="simple">
                    Simple (4 stages: Backlog, In Progress, Review, Done)
                  </option>
                </select>
              </label>

              <label className="kg-field">
                <span className="kg-label">Description</span>
                <textarea
                  className="kg-textarea"
                  rows={2}
                  placeholder="Purpose of this pipeline..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                />
              </label>

              <label className="kg-field">
                <span className="kg-label">Workspace directory (optional)</span>
                <input
                  className="kg-input kg-input-mono"
                  placeholder="/path/to/project"
                  value={newWorkspace}
                  onChange={(e) => setNewWorkspace(e.target.value)}
                />
              </label>
            </div>

            <div className="kg-modal-footer">
              <button type="button" className="kg-btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="kg-btn kg-btn-primary">
                + Create board
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
