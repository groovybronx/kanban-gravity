import { useState } from "react";
import type { Card, ChecklistItem } from "../../../shared/types.js";
import type { UpdateCardInput } from "../../hooks/useKanbanApp.js";
import { FileText, X } from "lucide-react";

interface CardChecklistAndFilesProps {
  card: Card;
  onUpdateCard: (input: UpdateCardInput) => Promise<unknown>;
  onOpenLinkedFile: (filePath: string) => void;
}

export function CardChecklistAndFiles({
  card,
  onUpdateCard,
  onOpenLinkedFile,
}: CardChecklistAndFilesProps) {
  const [newCheckText, setNewCheckText] = useState("");
  const [newFileText, setNewFileText] = useState("");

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

  return (
    <>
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
              <X size={12} strokeWidth={1.75} className="kg-icon" />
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
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <FileText size={12} strokeWidth={1.75} className="kg-icon" />{" "}
                  {filePath}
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
    </>
  );
}
