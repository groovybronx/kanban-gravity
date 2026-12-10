import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { parseTagInput, sortColumns } from "../../shared/defaults.js";
import type { Board, CardPriority, CardType } from "../../shared/types.js";
import type { CreateCardInput } from "../hooks/useKanbanApp.js";
import { PRIORITY_TOKENS } from "../theme.js";
import { ConfirmButton } from "./ConfirmButton.js";
import { ErrorBanner } from "./ErrorBanner.js";
import { CheckCircle2, Lightbulb, StickyNote } from "lucide-react";
import { ModalShell } from "./ModalShell.js";

export interface NewCardModalProps {
  board: Board;
  defaultColumnId?: string;
  defaultType?: CardType;
  errorMessage?: string | null;
  onClearError?: () => void;
  onClose: () => void;
  onCreateCard: (input: CreateCardInput) => Promise<unknown>;
}

const CARD_TYPE_OPTIONS: ReadonlyArray<{
  type: CardType;
  label: string;
  icon: ReactNode;
}> = [
  {
    type: "idea",
    label: "Idea",
    icon: <Lightbulb size={12} strokeWidth={1.75} className="kg-icon" />,
  },
  {
    type: "note",
    label: "Note",
    icon: <StickyNote size={12} strokeWidth={1.75} className="kg-icon" />,
  },
  {
    type: "task",
    label: "Task",
    icon: <CheckCircle2 size={12} strokeWidth={1.75} className="kg-icon" />,
  },
];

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
    const tags = parseTagInput(tagsText);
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
    <ModalShell
      onClose={onClose}
      maxWidth={460}
      ariaLabel="New card"
      header={<strong style={{ fontSize: 14 }}>New card</strong>}
    >
      <form onSubmit={(e) => void handleSubmit(e)}>
        <div className="kg-modal-body">
          <ErrorBanner message={errorMessage} onDismiss={onClearError} />
          <div className="kg-type-switch" role="tablist" aria-label="Card type">
            {CARD_TYPE_OPTIONS.map((opt) => (
              <button
                key={opt.type}
                type="button"
                role="tab"
                aria-selected={cardType === opt.type}
                className={`kg-btn kg-btn-sm ${cardType === opt.type ? "kg-btn-primary" : ""}`}
                onClick={() => setCardType(opt.type)}
              >
                {opt.icon}
                <span>{opt.label}</span>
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
            <span className="kg-label">Description & acceptance criteria</span>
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
                {(Object.keys(PRIORITY_TOKENS) as CardPriority[]).map((p) => (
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
    </ModalShell>
  );
}

export interface BoardSettingsModalProps {
  board: Board;
  totalBoards: number;
  errorMessage?: string | null;
  onClearError?: () => void;
  onClose: () => void;
  onPickWorkspace?: () => Promise<{
    path: string | null;
    cancelled: boolean;
    error?: string;
  }>;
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
  onPickWorkspace,
  onUpdateBoard,
  onCreateBoard,
  onDeleteBoard,
}: BoardSettingsModalProps) {
  const [mode, setMode] = useState<"edit" | "create">("edit");

  return (
    <ModalShell
      onClose={onClose}
      maxWidth={480}
      ariaLabel="Board settings"
      header={
        <div className="kg-card-badges">
          <button
            type="button"
            className={`kg-btn kg-btn-sm ${mode === "edit" ? "kg-btn-primary" : ""}`}
            onClick={() => setMode("edit")}
          >
            Current board
          </button>
          <button
            type="button"
            className={`kg-btn kg-btn-sm ${mode === "create" ? "kg-btn-primary" : ""}`}
            onClick={() => setMode("create")}
          >
            + New board
          </button>
        </div>
      }
    >
      {mode === "edit" ? (
        <EditBoardForm
          board={board}
          totalBoards={totalBoards}
          errorMessage={errorMessage}
          onClearError={onClearError}
          onClose={onClose}
          onPickWorkspace={onPickWorkspace}
          onUpdateBoard={onUpdateBoard}
          onDeleteBoard={onDeleteBoard}
        />
      ) : (
        <CreateBoardForm
          errorMessage={errorMessage}
          onClearError={onClearError}
          onClose={onClose}
          onPickWorkspace={onPickWorkspace}
          onCreateBoard={onCreateBoard}
        />
      )}
    </ModalShell>
  );
}

function EditBoardForm({
  board,
  totalBoards,
  errorMessage,
  onClearError,
  onClose,
  onPickWorkspace,
  onUpdateBoard,
  onDeleteBoard,
}: Pick<
  BoardSettingsModalProps,
  | "board"
  | "totalBoards"
  | "errorMessage"
  | "onClearError"
  | "onClose"
  | "onPickWorkspace"
  | "onUpdateBoard"
  | "onDeleteBoard"
>) {
  const [name, setName] = useState(board.name);
  const [description, setDescription] = useState(board.description);
  const [workspacePath, setWorkspacePath] = useState(board.workspacePath ?? "");
  const [keyPrefix, setKeyPrefix] = useState(board.keyPrefix);

  useEffect(() => {
    setName(board.name);
    setDescription(board.description);
    setWorkspacePath(board.workspacePath ?? "");
    setKeyPrefix(board.keyPrefix);
  }, [
    board.id,
    board.name,
    board.description,
    board.workspacePath,
    board.keyPrefix,
  ]);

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

  return (
    <form onSubmit={(e) => void handleSaveBoard(e)}>
      <div className="kg-modal-body">
        <ErrorBanner message={errorMessage} onDismiss={onClearError} />
        <BoardMetadataFields
          name={name}
          onNameChange={setName}
          nameLabel="Board name"
          keyPrefix={keyPrefix}
          onKeyPrefixChange={setKeyPrefix}
          prefixLabel="Card ID prefix"
          prefixRequired
          description={description}
          onDescriptionChange={setDescription}
          workspacePath={workspacePath}
          onWorkspacePathChange={setWorkspacePath}
          workspaceLabel="Linked workspace directory (required for Shell actions & relative file links)"
          workspacePlaceholder="/path/to/your/project"
          onPickWorkspace={onPickWorkspace}
        />
      </div>

      <div className="kg-modal-footer">
        <ConfirmButton
          key={board.id}
          label="Delete board"
          confirmLabel="Confirm delete"
          disabled={totalBoards <= 1}
          title={
            totalBoards <= 1
              ? "Cannot delete the last remaining board"
              : "Delete board"
          }
          onConfirm={async () => {
            const res = await onDeleteBoard(board.id);
            if (res) {
              onClose();
            }
            return Boolean(res);
          }}
        />
        <button type="submit" className="kg-btn kg-btn-primary">
          Save board
        </button>
      </div>
    </form>
  );
}

function CreateBoardForm({
  errorMessage,
  onClearError,
  onClose,
  onPickWorkspace,
  onCreateBoard,
}: Pick<
  BoardSettingsModalProps,
  | "errorMessage"
  | "onClearError"
  | "onClose"
  | "onPickWorkspace"
  | "onCreateBoard"
>) {
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newWorkspace, setNewWorkspace] = useState("");
  const [newPrefix, setNewPrefix] = useState("");
  const [newPreset, setNewPreset] = useState<"simple" | "advanced">("advanced");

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
    <form onSubmit={(e) => void handleCreateBoard(e)}>
      <div className="kg-modal-body">
        <ErrorBanner message={errorMessage} onDismiss={onClearError} />
        <BoardMetadataFields
          name={newName}
          onNameChange={setNewName}
          nameLabel="New board name"
          namePlaceholder="e.g. Mobile App v2"
          autoFocusName
          keyPrefix={newPrefix}
          onKeyPrefixChange={setNewPrefix}
          prefixLabel="Prefix (optional)"
          prefixPlaceholder="MOB"
          description={newDesc}
          onDescriptionChange={setNewDesc}
          descriptionPlaceholder="Purpose of this pipeline..."
          workspacePath={newWorkspace}
          onWorkspacePathChange={setNewWorkspace}
          workspaceLabel="Workspace directory (optional)"
          workspacePlaceholder="/path/to/project"
          onPickWorkspace={onPickWorkspace}
          afterPrefixSlot={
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
                  Advanced (7 stages: Backlog, Plan, Develop, Test, UAT, Deploy,
                  Complete)
                </option>
                <option value="simple">
                  Simple (4 stages: Backlog, In Progress, Review, Done)
                </option>
              </select>
            </label>
          }
        />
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
  );
}

interface BoardMetadataFieldsProps {
  name: string;
  onNameChange: (value: string) => void;
  nameLabel: string;
  namePlaceholder?: string;
  autoFocusName?: boolean;
  keyPrefix: string;
  onKeyPrefixChange: (value: string) => void;
  prefixLabel: string;
  prefixPlaceholder?: string;
  prefixRequired?: boolean;
  description: string;
  onDescriptionChange: (value: string) => void;
  descriptionPlaceholder?: string;
  workspacePath: string;
  onWorkspacePathChange: (value: string) => void;
  workspaceLabel: string;
  workspacePlaceholder?: string;
  onPickWorkspace?: BoardSettingsModalProps["onPickWorkspace"];
  afterPrefixSlot?: ReactNode;
}

function BoardMetadataFields({
  name,
  onNameChange,
  nameLabel,
  namePlaceholder,
  autoFocusName = false,
  keyPrefix,
  onKeyPrefixChange,
  prefixLabel,
  prefixPlaceholder,
  prefixRequired = false,
  description,
  onDescriptionChange,
  descriptionPlaceholder,
  workspacePath,
  onWorkspacePathChange,
  workspaceLabel,
  workspacePlaceholder,
  onPickWorkspace,
  afterPrefixSlot,
}: BoardMetadataFieldsProps) {
  const [isPicking, setIsPicking] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);

  const handleBrowseWorkspace = async () => {
    if (!onPickWorkspace || isPicking) return;
    setIsPicking(true);
    setPickerError(null);
    try {
      const result = await onPickWorkspace();
      if (result.error) {
        setPickerError(result.error);
        return;
      }
      if (!result.cancelled && result.path) {
        onWorkspacePathChange(result.path);
      }
    } finally {
      setIsPicking(false);
    }
  };

  return (
    <>
      <div className="kg-grid-2">
        <label className="kg-field">
          <span className="kg-label">{nameLabel}</span>
          <input
            className="kg-input"
            autoFocus={autoFocusName}
            required
            placeholder={namePlaceholder}
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
          />
        </label>
        <label className="kg-field">
          <span className="kg-label">{prefixLabel}</span>
          <input
            className="kg-input kg-input-mono"
            maxLength={8}
            required={prefixRequired}
            placeholder={prefixPlaceholder}
            value={keyPrefix}
            onChange={(e) => onKeyPrefixChange(e.target.value)}
          />
        </label>
      </div>

      {afterPrefixSlot}

      <label className="kg-field">
        <span className="kg-label">Description</span>
        <textarea
          className="kg-textarea"
          rows={2}
          placeholder={descriptionPlaceholder}
          value={description}
          onChange={(e) => onDescriptionChange(e.target.value)}
        />
      </label>

      <div className="kg-field">
        <label className="kg-label" htmlFor="kg-board-workspace-input">
          {workspaceLabel}
        </label>
        <div className="kg-workspace-input-row">
          <input
            id="kg-board-workspace-input"
            className="kg-input kg-input-mono"
            placeholder={workspacePlaceholder}
            value={workspacePath}
            onChange={(e) => {
              setPickerError(null);
              onWorkspacePathChange(e.target.value);
            }}
          />
          {onPickWorkspace && (
            <button
              type="button"
              className="kg-btn kg-btn-sm"
              disabled={isPicking}
              onClick={() => void handleBrowseWorkspace()}
              title="Choose workspace folder"
            >
              {isPicking ? "Opening..." : "Browse..."}
            </button>
          )}
        </div>
        {pickerError && (
          <div className="kg-field-hint kg-field-hint-warn">{pickerError}</div>
        )}
      </div>
    </>
  );
}
