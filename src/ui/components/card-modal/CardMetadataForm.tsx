import type { FormEvent } from "react";
import type {
  Card,
  CardPriority,
  Column,
  IdeaStatus,
  TaskStatus,
} from "../../../shared/types.js";
import { PRIORITY_TOKENS } from "../../theme.js";
import type { CardDraftField, CardDraftState } from "./cardDraftHelpers.js";

interface CardMetadataFormProps {
  card: Card;
  sortedColumns: Column[];
  draft: CardDraftState;
  isMutating: boolean;
  onUpdateDraft: (
    patch: Partial<CardDraftState>,
    dirtyField: CardDraftField,
  ) => void;
  onMoveCard: (cardId: string, targetColumnId: string) => Promise<unknown>;
  onSubmit: (e: FormEvent) => Promise<void>;
}

export function CardMetadataForm({
  card,
  sortedColumns,
  draft,
  isMutating,
  onUpdateDraft,
  onMoveCard,
  onSubmit,
}: CardMetadataFormProps) {
  return (
    <form
      id="kg-card-edit-form"
      onSubmit={(e) => void onSubmit(e)}
      className="kg-section"
    >
      <label className="kg-field">
        <span className="kg-label">Title</span>
        <input
          className="kg-input"
          required
          value={draft.title}
          onChange={(e) => onUpdateDraft({ title: e.target.value }, "title")}
        />
      </label>

      <label className="kg-field">
        <span className="kg-label">Description</span>
        <textarea
          className="kg-textarea"
          rows={3}
          value={draft.description}
          onChange={(e) =>
            onUpdateDraft({ description: e.target.value }, "description")
          }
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
              value={draft.ideaStatus}
              onChange={(e) =>
                onUpdateDraft(
                  { ideaStatus: e.target.value as IdeaStatus },
                  "ideaStatus",
                )
              }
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
            value={draft.priority}
            onChange={(e) =>
              onUpdateDraft(
                { priority: e.target.value as CardPriority },
                "priority",
              )
            }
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
              checked={draft.pinned}
              onChange={(e) =>
                onUpdateDraft({ pinned: e.target.checked }, "pinned")
              }
            />
            <span>Pinned</span>
          </label>
          <label className="kg-check-inline">
            <input
              type="checkbox"
              checked={draft.favorite}
              onChange={(e) =>
                onUpdateDraft({ favorite: e.target.checked }, "favorite")
              }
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
          value={draft.tagsText}
          onChange={(e) =>
            onUpdateDraft({ tagsText: e.target.value }, "tagsText")
          }
        />
      </label>

      {card.type === "task" && (
        <div className="kg-grid-2">
          <label className="kg-field">
            <span className="kg-label">Task status</span>
            <select
              className="kg-form-select"
              value={draft.taskStatus}
              onChange={(e) =>
                onUpdateDraft(
                  { taskStatus: e.target.value as TaskStatus },
                  "taskStatus",
                )
              }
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
                checked={draft.blocked}
                onChange={(e) =>
                  onUpdateDraft({ blocked: e.target.checked }, "blockedUnit")
                }
              />
              <span>Task is blocked</span>
            </label>
          </div>
        </div>
      )}

      {card.type === "task" && draft.blocked && (
        <label className="kg-field">
          <span className="kg-label">Blocker reason</span>
          <input
            className="kg-input"
            placeholder="Describe why this task is blocked..."
            value={draft.blockerReason}
            onChange={(e) =>
              onUpdateDraft({ blockerReason: e.target.value }, "blockedUnit")
            }
          />
        </label>
      )}

      <label className="kg-field">
        <span className="kg-label">Notes & acceptance criteria</span>
        <textarea
          className="kg-textarea"
          rows={3}
          placeholder="Implementation notes, edge cases, UAT remarks..."
          value={draft.notes}
          onChange={(e) => onUpdateDraft({ notes: e.target.value }, "notes")}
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
  );
}
