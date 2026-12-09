import type {
  Board,
  Card,
  CardPriority,
  GitWorkspaceStatus,
  IdeaStatus,
  TaskStatus,
} from "../../../shared/types.js";
import type {
  LinkGitToCardInput,
  RequestRunChangesInput,
  SendConversationMessageInput,
  UpdateCardInput,
} from "../../hooks/useKanbanApp.js";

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
