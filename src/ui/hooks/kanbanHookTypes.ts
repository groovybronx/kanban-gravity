import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type {
  CardPriority,
  CardType,
  ChecklistItem,
  IdeaStatus,
  KnowledgeCategory,
  NoteStatus,
  StageColor,
  TaskStatus,
} from "../../shared/types.js";

export interface CreateCardInput {
  type?: CardType;
  columnId?: string;
  title: string;
  description?: string;
  priority: CardPriority;
  tags: string[];
}

export interface UpdateCardInput {
  cardId: string;
  title?: string;
  description?: string;
  priority?: CardPriority;
  tags?: string[];
  linkedFiles?: string[];
  checklist?: ChecklistItem[];
  notes?: string;
  ideaStatus?: IdeaStatus;
  noteStatus?: NoteStatus;
  pinned?: boolean;
  favorite?: boolean;
  taskStatus?: TaskStatus;
  blocked?: boolean;
  blockerReason?: string | null;
  restore?: boolean;
}

export interface ConvertIdeaInput {
  ideaId: string;
  title: string;
  description?: string;
  priority: CardPriority;
  tags: string[];
}

export interface SendConversationMessageInput {
  cardId?: string | null;
  conversationId?: string;
  content: string;
  dispatchToAgent?: boolean;
}

export interface QueueInstructionInput {
  taskId?: string | null;
  conversationId?: string | null;
  content: string;
  attemptDelivery?: boolean;
}

export interface ProposeDecisionInput {
  title: string;
  description?: string;
  rationale?: string;
  category?: KnowledgeCategory | null;
  tags?: string[];
}

export interface RequestRunChangesInput {
  runId: string;
  taskId: string;
  conversationId?: string | null;
  feedback: string;
}

export interface LinkGitToCardInput {
  cardId: string;
  branch?: string | null;
  linkCurrentBranch?: boolean;
  expectedBranch?: string | null;
  expectedWorkspacePath?: string | null;
  commitShas?: string[];
  removeCommitShas?: string[];
  linkedFiles?: string[];
  linkModifiedFiles?: boolean;
  replaceLinkedFiles?: boolean;
  commitLimit?: number;
}

export interface ToastItem {
  id: string;
  title: string;
  detail: string;
  tone: StageColor;
}

export interface HostCapabilityFlags {
  canMessage: boolean;
  canUpdateContext: boolean;
  canCallServerTools: boolean;
}

export const AntigravityMessageMetaSchema = z
  .object({
    "com.google.antigravity/message": z
      .object({
        conversationId: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const ToggleAuxPaneResponseSchema = z
  .object({
    isError: z.boolean().optional(),
  })
  .passthrough();

export const SendMessageResponseSchema = z
  .object({
    isError: z.boolean().optional(),
    _meta: AntigravityMessageMetaSchema.optional(),
  })
  .passthrough();

/**
 * Antigravity host extensions on top of standard `@modelcontextprotocol/ext-apps`
 * request types (custom `_meta` on `ui/message` and `toggle-aux-pane` method).
 */
export interface AntigravityHostClient {
  request<T extends z.ZodTypeAny>(
    req:
      | {
          method: "ui/message";
          params: {
            role: "user";
            content: Array<{ type: "text"; text: string }>;
            _meta: { "com.google.antigravity/message": { target: "new" } };
          };
        }
      | {
          method: "com.google.antigravity/toggle-aux-pane";
          params: { tabType: "fileView"; uri: string };
        },
    schema: T,
  ): Promise<z.infer<T>>;
}

export function extractToolErrorMessage(result: CallToolResult): string {
  const textParts = result.content
    .filter(
      (item): item is { type: "text"; text: string } => item.type === "text",
    )
    .map((item) => item.text);
  return (
    textParts.join(" ").trim() || "Tool call failed without error details."
  );
}

export function buildFileUri(
  filePath: string,
  workspacePath: string | null,
): string {
  const trimmed = filePath.trim();
  if (trimmed.startsWith("file://")) {
    return trimmed;
  }
  const normalizedWorkspace = workspacePath?.replace(/\/+$/, "") ?? "";
  const isAbsoluteUnix = trimmed.startsWith("/");
  const isAbsoluteWin = /^[a-zA-Z]:[\\/]/.test(trimmed);

  let fullPath = trimmed;
  if (!isAbsoluteUnix && !isAbsoluteWin && normalizedWorkspace) {
    fullPath = `${normalizedWorkspace}/${trimmed.replace(/^\.?\//, "")}`;
  }
  const encodedPath = fullPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return encodedPath.startsWith("/")
    ? `file://${encodedPath}`
    : `file:///${encodedPath}`;
}
