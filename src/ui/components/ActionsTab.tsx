import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { inferColumnRole } from "../../shared/defaults.js";
import type {
  AgentTarget,
  Board,
  Column,
  ColumnRole,
  StageColor,
} from "../../shared/types.js";
import { STAGE_COLOR_KEYS, STAGE_COLORS } from "../theme.js";

export interface ActionsTabProps {
  board: Board;
  initialEditingColumnId: string | null;
  onSaveColumns: (columns: Column[]) => Promise<unknown>;
}

type ActionKindSelection = "agent_prompt" | "shell_command" | "none";

const COLUMN_ROLES: readonly ColumnRole[] = [
  "backlog",
  "active",
  "review",
  "done",
];

interface ColumnDraft {
  title: string;
  role: ColumnRole;
  color: StageColor;
  wipLimit: string;
  kind: ActionKindSelection;
  label: string;
  target: AgentTarget;
  promptTemplate: string;
  command: string;
  timeoutSec: string;
}

function columnToDraft(col: Column): ColumnDraft {
  return {
    title: col.title,
    role: inferColumnRole(col),
    color: col.color,
    wipLimit: col.wipLimit !== null ? String(col.wipLimit) : "",
    kind: col.action ? col.action.kind : "none",
    label: col.action?.label ?? "",
    target: col.action?.kind === "agent_prompt" ? col.action.target : "current",
    promptTemplate:
      col.action?.kind === "agent_prompt"
        ? col.action.promptTemplate
        : 'Work on {{card.id}} — "{{card.title}}".\n\n{{card.description}}',
    command:
      col.action?.kind === "shell_command" ? col.action.command : "pnpm test",
    timeoutSec:
      col.action?.kind === "shell_command"
        ? String(Math.round(col.action.timeoutMs / 1000))
        : "60",
  };
}

export function ActionsTab({
  board,
  initialEditingColumnId,
  onSaveColumns,
}: ActionsTabProps) {
  const sortedColumns = [...board.columns].sort((a, b) => a.order - b.order);
  const [editingId, setEditingId] = useState<string | null>(
    initialEditingColumnId,
  );
  const [draft, setDraft] = useState<ColumnDraft | null>(() => {
    if (!initialEditingColumnId) return null;
    const found = sortedColumns.find((c) => c.id === initialEditingColumnId);
    return found ? columnToDraft(found) : null;
  });
  const [newColTitle, setNewColTitle] = useState("");
  const [newColRole, setNewColRole] = useState<ColumnRole>("active");
  const [newColColor, setNewColColor] = useState<StageColor>("blue");
  const [confirmDeleteColId, setConfirmDeleteColId] = useState<string | null>(
    null,
  );

  useEffect(() => {
    if (initialEditingColumnId) {
      const found = sortedColumns.find((c) => c.id === initialEditingColumnId);
      if (found) {
        setEditingId(found.id);
        setDraft(columnToDraft(found));
      }
    }
  }, [initialEditingColumnId]);

  const startEditing = (col: Column) => {
    setConfirmDeleteColId(null);
    if (editingId === col.id) {
      setEditingId(null);
      setDraft(null);
      return;
    }
    setEditingId(col.id);
    setDraft(columnToDraft(col));
  };

  const handleSaveColumn = async (e: FormEvent, colId: string) => {
    e.preventDefault();
    if (!draft) return;

    const trimmedTitle = draft.title.trim();
    if (!trimmedTitle) return;

    const parsedWip = draft.wipLimit.trim()
      ? Number.parseInt(draft.wipLimit, 10)
      : null;
    const wipLimit =
      parsedWip !== null && !Number.isNaN(parsedWip) && parsedWip >= 1
        ? parsedWip
        : null;

    const timeoutMs = Math.max(
      1_000,
      Math.min(300_000, (Number.parseInt(draft.timeoutSec, 10) || 60) * 1000),
    );

    const updatedAction: Column["action"] =
      draft.kind === "none"
        ? null
        : draft.kind === "shell_command"
          ? {
              kind: "shell_command",
              label: draft.label.trim() || "Run Command",
              command: draft.command.trim() || "echo done",
              timeoutMs,
            }
          : {
              kind: "agent_prompt",
              label: draft.label.trim() || "Run Agent",
              target: draft.target,
              promptTemplate:
                draft.promptTemplate.trim() ||
                'Work on {{card.id}} — "{{card.title}}".',
            };

    const nextColumns = sortedColumns.map((col, idx) =>
      col.id === colId
        ? {
            ...col,
            title: trimmedTitle,
            role: draft.role,
            color: draft.color,
            order: idx,
            wipLimit,
            action: updatedAction,
          }
        : { ...col, order: idx },
    );

    const res = await onSaveColumns(nextColumns);
    if (res) {
      setEditingId(null);
      setDraft(null);
    }
  };

  const handleReorder = async (index: number, direction: -1 | 1) => {
    const swapIndex = index + direction;
    if (swapIndex < 0 || swapIndex >= sortedColumns.length) return;
    const next = [...sortedColumns];
    const current = next[index];
    const target = next[swapIndex];
    if (!current || !target) return;
    next[index] = target;
    next[swapIndex] = current;
    await onSaveColumns(next.map((c, idx) => ({ ...c, order: idx })));
  };

  const handleDeleteColumn = async (colId: string) => {
    const next = sortedColumns
      .filter((c) => c.id !== colId)
      .map((c, idx) => ({ ...c, order: idx }));
    const res = await onSaveColumns(next);
    if (res && editingId === colId) {
      setEditingId(null);
      setDraft(null);
    }
  };

  const handleAddColumn = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newColTitle.trim();
    if (!trimmed) return;
    const baseSlug =
      trimmed
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "stage";
    let id = baseSlug;
    let suffix = 2;
    while (sortedColumns.some((c) => c.id === id)) {
      id = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const nextColumn: Column = {
      id,
      title: trimmed,
      role: newColRole,
      color: newColColor,
      order: sortedColumns.length,
      wipLimit: null,
      action: {
        kind: "agent_prompt",
        label: `Run ${trimmed}`,
        target: "current",
        promptTemplate: `Process {{card.id}} — "{{card.title}}" for stage ${trimmed}.\n\n{{card.description}}`,
      },
    };
    const res = await onSaveColumns([...sortedColumns, nextColumn]);
    if (res) {
      setNewColTitle("");
    }
  };

  return (
    <section className="kg-section">
      <div className="kg-section-head">
        <div>
          <h2 className="kg-section-title">Stage columns & linked actions</h2>
          <span className="kg-section-meta">
            Variables: {"{{card.id}}"}, {"{{card.title}}"},{" "}
            {"{{card.description}}"}, {"{{card.notes}}"},{" "}
            {"{{board.workspacePath}}"}
          </span>
        </div>
      </div>

      <div className="kg-section">
        {sortedColumns.map((col, idx) => {
          const token = STAGE_COLORS[col.color];
          const cardCount = board.cards.filter(
            (c) =>
              c.columnId === col.id &&
              c.type === "task" &&
              c.archivedAt === null,
          ).length;
          const isEditing = editingId === col.id && draft !== null;

          const cardStyle = {
            "--accent-color": token.hex,
            "--accent-glow": token.glow,
            cursor: "default",
          } as CSSProperties;

          return (
            <div key={col.id} className="kg-card" style={cardStyle}>
              <div className="kg-card-top">
                <div className="kg-card-badges">
                  <span style={{ fontWeight: 600 }}>{col.title}</span>
                  <span className="chip chip-slate chip-mono">
                    {inferColumnRole(col)}
                  </span>
                  <span className="chip chip-slate chip-mono">
                    {cardCount} cards
                  </span>
                  {col.action ? (
                    <span
                      className={`chip ${
                        col.action.kind === "shell_command"
                          ? "chip-amber"
                          : "chip-blue"
                      }`}
                    >
                      {col.action.kind === "shell_command"
                        ? "Shell MCP"
                        : "Agent Prompt"}
                    </span>
                  ) : (
                    <span className="chip chip-slate">No action</span>
                  )}
                </div>

                <div className="kg-card-moves">
                  <button
                    type="button"
                    className="kg-btn kg-btn-sm kg-btn-icon"
                    disabled={idx === 0}
                    title="Move stage up"
                    onClick={() => void handleReorder(idx, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="kg-btn kg-btn-sm kg-btn-icon"
                    disabled={idx === sortedColumns.length - 1}
                    title="Move stage down"
                    onClick={() => void handleReorder(idx, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="kg-btn kg-btn-sm"
                    onClick={() => startEditing(col)}
                  >
                    {isEditing ? "Close" : "Edit"}
                  </button>
                </div>
              </div>

              {!isEditing && col.action && (
                <pre className="kg-code-block">
                  {`Button: ${col.action.label}${
                    col.action.kind === "agent_prompt"
                      ? ` (${col.action.target})`
                      : ""
                  }\n${
                    col.action.kind === "shell_command"
                      ? `$ ${col.action.command}`
                      : col.action.promptTemplate
                  }`}
                </pre>
              )}

              {isEditing && draft && (
                <form
                  onSubmit={(e) => void handleSaveColumn(e, col.id)}
                  className="kg-section"
                  style={{
                    borderTop: "1px solid var(--kg-border)",
                    paddingTop: 10,
                  }}
                >
                  <div className="kg-grid-2">
                    <label className="kg-field">
                      <span className="kg-label">Stage name</span>
                      <input
                        className="kg-input"
                        required
                        value={draft.title}
                        onChange={(e) =>
                          setDraft({ ...draft, title: e.target.value })
                        }
                      />
                    </label>
                    <label className="kg-field">
                      <span className="kg-label">Column role</span>
                      <select
                        className="kg-form-select"
                        value={draft.role}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            role: e.target.value as ColumnRole,
                          })
                        }
                      >
                        {COLUMN_ROLES.map((roleKey) => (
                          <option key={roleKey} value={roleKey}>
                            {roleKey}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="kg-grid-2">
                    <label className="kg-field">
                      <span className="kg-label">Accent color</span>
                      <select
                        className="kg-form-select"
                        value={draft.color}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            color: e.target.value as StageColor,
                          })
                        }
                      >
                        {STAGE_COLOR_KEYS.map((colorKey) => (
                          <option key={colorKey} value={colorKey}>
                            {colorKey}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="kg-field">
                      <span className="kg-label">WIP limit (optional)</span>
                      <input
                        className="kg-input kg-input-mono"
                        type="number"
                        min={1}
                        max={99}
                        placeholder="No limit"
                        value={draft.wipLimit}
                        onChange={(e) =>
                          setDraft({ ...draft, wipLimit: e.target.value })
                        }
                      />
                    </label>
                  </div>

                  <div className="kg-grid-2">
                    <label className="kg-field">
                      <span className="kg-label">Action type</span>
                      <select
                        className="kg-form-select"
                        value={draft.kind}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            kind: e.target.value as ActionKindSelection,
                          })
                        }
                      >
                        <option value="agent_prompt">Agent Prompt</option>
                        <option value="shell_command">
                          Shell Command (MCP)
                        </option>
                        <option value="none">None</option>
                      </select>
                    </label>
                    <div />
                  </div>

                  {draft.kind !== "none" && (
                    <div className="kg-grid-2">
                      <label className="kg-field">
                        <span className="kg-label">Button label</span>
                        <input
                          className="kg-input"
                          required
                          placeholder="e.g. Draft Plan / Run Tests"
                          value={draft.label}
                          onChange={(e) =>
                            setDraft({ ...draft, label: e.target.value })
                          }
                        />
                      </label>

                      {draft.kind === "agent_prompt" ? (
                        <label className="kg-field">
                          <span className="kg-label">
                            Default dispatch target
                          </span>
                          <select
                            className="kg-form-select"
                            value={draft.target}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                target: e.target.value as AgentTarget,
                              })
                            }
                          >
                            <option value="current">Active conversation</option>
                            <option value="new">New background chat</option>
                            <option value="context_only">
                              Attach context pill
                            </option>
                          </select>
                        </label>
                      ) : (
                        <label className="kg-field">
                          <span className="kg-label">Timeout (seconds)</span>
                          <input
                            className="kg-input kg-input-mono"
                            type="number"
                            min={1}
                            max={300}
                            value={draft.timeoutSec}
                            onChange={(e) =>
                              setDraft({ ...draft, timeoutSec: e.target.value })
                            }
                          />
                        </label>
                      )}
                    </div>
                  )}

                  {draft.kind === "agent_prompt" && (
                    <label className="kg-field">
                      <span className="kg-label">Prompt template</span>
                      <textarea
                        className="kg-textarea kg-input-mono"
                        rows={3}
                        required
                        value={draft.promptTemplate}
                        onChange={(e) =>
                          setDraft({ ...draft, promptTemplate: e.target.value })
                        }
                      />
                    </label>
                  )}

                  {draft.kind === "shell_command" && (
                    <label className="kg-field">
                      <span className="kg-label">
                        Shell command (runs in board workspacePath)
                      </span>
                      <input
                        className="kg-input kg-input-mono"
                        required
                        placeholder="pnpm test"
                        value={draft.command}
                        onChange={(e) =>
                          setDraft({ ...draft, command: e.target.value })
                        }
                      />
                    </label>
                  )}

                  <div className="kg-section-head" style={{ paddingTop: 4 }}>
                    {confirmDeleteColId === col.id ? (
                      <div className="kg-card-badges">
                        <button
                          type="button"
                          className="kg-btn kg-btn-danger kg-btn-sm"
                          disabled={cardCount > 0 || sortedColumns.length <= 1}
                          onClick={() => {
                            setConfirmDeleteColId(null);
                            void handleDeleteColumn(col.id);
                          }}
                        >
                          Confirm remove
                        </button>
                        <button
                          type="button"
                          className="kg-btn kg-btn-sm"
                          onClick={() => setConfirmDeleteColId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="kg-btn kg-btn-danger kg-btn-sm"
                        disabled={cardCount > 0 || sortedColumns.length <= 1}
                        title={
                          cardCount > 0
                            ? "Move or delete all cards in this column before removing it"
                            : "Remove column"
                        }
                        onClick={() => setConfirmDeleteColId(col.id)}
                      >
                        Remove column
                      </button>
                    )}

                    <button type="submit" className="kg-btn kg-btn-primary">
                      Save stage
                    </button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>

      {/* Add new custom column */}
      <form
        onSubmit={(e) => void handleAddColumn(e)}
        className="kg-glass"
        style={{
          padding: 12,
          display: "flex",
          gap: 8,
          flexWrap: "wrap",
          alignItems: "flex-end",
        }}
      >
        <label className="kg-field" style={{ flex: "1 1 160px" }}>
          <span className="kg-label">Add custom stage</span>
          <input
            className="kg-input"
            placeholder="e.g. Security Review"
            value={newColTitle}
            onChange={(e) => setNewColTitle(e.target.value)}
          />
        </label>
        <label className="kg-field" style={{ flex: "0 0 110px" }}>
          <span className="kg-label">Role</span>
          <select
            className="kg-form-select"
            value={newColRole}
            onChange={(e) => setNewColRole(e.target.value as ColumnRole)}
          >
            {COLUMN_ROLES.map((roleKey) => (
              <option key={roleKey} value={roleKey}>
                {roleKey}
              </option>
            ))}
          </select>
        </label>
        <label className="kg-field" style={{ flex: "0 0 110px" }}>
          <span className="kg-label">Color</span>
          <select
            className="kg-form-select"
            value={newColColor}
            onChange={(e) => setNewColColor(e.target.value as StageColor)}
          >
            {STAGE_COLOR_KEYS.map((colorKey) => (
              <option key={colorKey} value={colorKey}>
                {colorKey}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="kg-btn kg-btn-primary">
          + Add stage
        </button>
      </form>
    </section>
  );
}
