import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { renderActionTemplate } from "../../shared/template.js";
import {
  GitWorkspaceStatusSchema,
  KanbanViewPayloadSchema,
  PendingInstructionSchema,
  type AgentTarget,
  type Board,
  type Card,
  type CardPriority,
  type CardType,
  type ChecklistItem,
  type Column,
  type GitWorkspaceStatus,
  type IdeaStatus,
  type KanbanViewPayload,
  type KnowledgeCategory,
  type NoteStatus,
  type PendingInstruction,
  type StageColor,
  type TaskStatus,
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
  linkModifiedFiles?: boolean;
  files?: string[];
  runId?: string;
}

const GitLinkResultSummarySchema = z.object({
  changed: z.boolean().optional(),
  warnings: z.array(z.string()).optional(),
});

const InstructionToolResultSchema = z.object({
  instruction: PendingInstructionSchema,
});

function buildInstructionDispatchPrompt(
  board: Board,
  instruction: PendingInstruction,
): string {
  const card = instruction.taskId
    ? board.cards.find((c) => c.id === instruction.taskId)
    : undefined;
  const approvedDecisions = board.decisions
    .filter((d) => d.status === "approved")
    .slice(0, 5);

  const lines: string[] = [
    `[Kanban Gravity Instruction ${instruction.id}]`,
    `Project: ${board.name} (${board.id})`,
  ];
  if (card) {
    lines.push(
      `Card: ${card.id} [${card.type}] — ${card.title} (priority: ${card.priority})`,
    );
    if (card.description.trim()) {
      lines.push(`Description: ${card.description.trim()}`);
    }
    if (card.linkedCardIds.length > 0) {
      lines.push(`Linked cards: ${card.linkedCardIds.join(", ")}`);
    }
  } else {
    lines.push("Scope: Project general conversation");
  }
  if (approvedDecisions.length > 0) {
    lines.push(
      `Approved decisions: ${approvedDecisions.map((d) => `${d.id}: ${d.title}`).join("; ")}`,
    );
  }
  lines.push("");
  lines.push("Instruction:");
  lines.push(instruction.content);
  lines.push("");
  lines.push(
    `When you receive this instruction, acknowledge it with MCP tool instruction_acknowledge(boardId="${board.id}", instructionId="${instruction.id}") and record your reply with conversation_add_message.`,
  );
  return lines.join("\n");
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

const AntigravityMessageMetaSchema = z
  .object({
    "com.google.antigravity/message": z
      .object({
        conversationId: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const ToggleAuxPaneResponseSchema = z
  .object({
    isError: z.boolean().optional(),
  })
  .passthrough();

const SendMessageResponseSchema = z
  .object({
    isError: z.boolean().optional(),
    _meta: AntigravityMessageMetaSchema.optional(),
  })
  .passthrough();

/**
 * Antigravity host extensions on top of standard `@modelcontextprotocol/ext-apps`
 * request types (custom `_meta` on `ui/message` and `toggle-aux-pane` method).
 */
interface AntigravityHostClient {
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

function extractToolErrorMessage(result: CallToolResult): string {
  const textParts = result.content
    .filter(
      (item): item is { type: "text"; text: string } => item.type === "text",
    )
    .map((item) => item.text);
  return (
    textParts.join(" ").trim() || "Tool call failed without error details."
  );
}

function buildFileUri(filePath: string, workspacePath: string | null): string {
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

export interface FocusRefreshTracker {
  getActiveBoardId: () => string | undefined;
  getGeneration: () => number;
  commitRefreshView: (payload: KanbanViewPayload) => void;
  setErrorMessage: (message: string) => void;
}

/**
 * Executes a background focus/visibility refresh, ignoring any result or error
 * if the active board or view generation changed while the request was in flight,
 * and committing valid views without clearing an existing error banner.
 */
export async function runGuardedFocusRefresh(
  fetcher: (boardId: string) => Promise<CallToolResult>,
  tracker: FocusRefreshTracker,
): Promise<boolean> {
  const requestedBoardId = tracker.getActiveBoardId();
  if (!requestedBoardId) {
    return false;
  }
  const startGeneration = tracker.getGeneration();
  const isCurrent = () =>
    tracker.getGeneration() === startGeneration &&
    tracker.getActiveBoardId() === requestedBoardId;

  try {
    const res = await fetcher(requestedBoardId);
    if (!isCurrent()) {
      return false;
    }
    if (res.isError) {
      tracker.setErrorMessage(extractToolErrorMessage(res));
      return false;
    }
    if (!res.structuredContent) {
      return false;
    }
    const parsed = KanbanViewPayloadSchema.safeParse(res.structuredContent);
    if (!parsed.success) {
      tracker.setErrorMessage(
        `Unexpected board payload: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
      );
      return false;
    }
    tracker.commitRefreshView(parsed.data);
    return true;
  } catch (err: unknown) {
    if (!isCurrent()) {
      return false;
    }
    const msg = err instanceof Error ? err.message : String(err);
    tracker.setErrorMessage(`Focus refresh failed: ${msg}`);
    return false;
  }
}

export function useKanbanApp() {
  const [view, setView] = useState<KanbanViewPayload | null>(null);
  const [gitStatus, setGitStatus] = useState<GitWorkspaceStatus | null>(null);
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>(
    undefined,
  );
  const [pendingMutations, setPendingMutations] = useState(0);
  const isMutating = pendingMutations > 0;
  const beginMutation = useCallback(
    () => setPendingMutations((c) => c + 1),
    [],
  );
  const endMutation = useCallback(
    () => setPendingMutations((c) => Math.max(0, c - 1)),
    [],
  );
  const isRefreshingRef = useRef(false);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const activeBoardIdRef = useRef<string | undefined>(undefined);
  activeBoardIdRef.current = view?.activeBoardId;
  const viewGenerationRef = useRef(0);
  const lastGitBoardIdRef = useRef<string | undefined>(undefined);
  const gitRequestSeqRef = useRef(0);
  const [capabilities, setCapabilities] = useState<HostCapabilityFlags>({
    canMessage: false,
    canUpdateContext: false,
    canCallServerTools: true,
  });

  const pushToast = useCallback(
    (title: string, detail: string, tone: StageColor = "teal") => {
      const id = `toast-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, detail, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4500);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const applyToolResult = useCallback(
    (result: CallToolResult): KanbanViewPayload | null => {
      if (result.isError) {
        setErrorMessage(extractToolErrorMessage(result));
        return null;
      }
      if (!result.structuredContent) {
        return null;
      }
      const parsed = KanbanViewPayloadSchema.safeParse(
        result.structuredContent,
      );
      if (!parsed.success) {
        setErrorMessage(
          `Unexpected board payload: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        );
        return null;
      }
      viewGenerationRef.current += 1;
      activeBoardIdRef.current = parsed.data.activeBoardId;
      setErrorMessage(null);
      setView(parsed.data);
      return parsed.data;
    },
    [],
  );

  const {
    app,
    isConnected,
    error: connectionError,
  } = useApp({
    appInfo: { name: "Kanban Gravity", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (appInstance) => {
      appInstance.ontoolinput = () => {
        beginMutation();
      };
      appInstance.ontoolresult = (result) => {
        endMutation();
        if (result.isError) {
          setErrorMessage(extractToolErrorMessage(result));
          return;
        }
        if (!result.structuredContent) {
          return;
        }
        const parsed = KanbanViewPayloadSchema.safeParse(
          result.structuredContent,
        );
        if (parsed.success) {
          viewGenerationRef.current += 1;
          activeBoardIdRef.current = parsed.data.activeBoardId;
          setErrorMessage(null);
          setView(parsed.data);
          return;
        }
        // V1 domain tools (card_*, agent_*, knowledge_*, instruction_*, conversation_*)
        // return entity-scoped structuredContent instead of a full KanbanViewPayload.
        // Refresh the board silently so external agent tool calls sync the UI.
        void appInstance
          .callServerTool({
            name: "kanban_get_board",
            arguments: activeBoardIdRef.current
              ? { boardId: activeBoardIdRef.current }
              : {},
          })
          .then((refreshResult) => {
            applyToolResult(refreshResult);
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            setErrorMessage(`Failed to refresh board: ${msg}`);
          });
      };
      appInstance.ontoolcancelled = (params) => {
        endMutation();
        if (params.reason) {
          setErrorMessage(`Operation cancelled: ${params.reason}`);
        }
      };
      appInstance.onhostcontextchanged = (ctx) => {
        setHostContext((prev) => ({ ...prev, ...ctx }));
      };
      appInstance.onerror = (err) => {
        setErrorMessage(err.message);
      };
    },
  });

  useHostStyles(app, hostContext ?? app?.getHostContext());

  useEffect(() => {
    if (connectionError) {
      setErrorMessage(connectionError.message);
    }
  }, [connectionError]);

  useEffect(() => {
    if (!app || !isConnected) {
      return;
    }
    const ctx = app.getHostContext();
    if (ctx) {
      setHostContext(ctx);
    }
    const caps = app.getHostCapabilities();
    setCapabilities({
      canMessage: Boolean(caps?.message),
      canUpdateContext: Boolean(caps?.updateModelContext),
      canCallServerTools: Boolean(caps?.serverTools ?? true),
    });
  }, [app, isConnected]);

  const callTool = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<KanbanViewPayload | null> => {
      if (!app) {
        setErrorMessage("Not connected to the Antigravity MCP host yet.");
        return null;
      }
      beginMutation();
      try {
        const result = await app.callServerTool({ name, arguments: args });
        return applyToolResult(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast("Tool error", message, "amber");
        return null;
      } finally {
        endMutation();
      }
    },
    [app, applyToolResult, beginMutation, endMutation, pushToast],
  );

  useEffect(() => {
    if (!app || !isConnected || view !== null) {
      return;
    }
    const timer = window.setTimeout(() => {
      void callTool("kanban_get_board", {});
    }, 150);
    return () => window.clearTimeout(timer);
  }, [app, isConnected, view, callTool]);

  useEffect(() => {
    if (!app || !isConnected) {
      return;
    }
    const syncBoardOnFocus = () => {
      if (
        document.visibilityState === "hidden" ||
        isRefreshingRef.current ||
        !activeBoardIdRef.current
      ) {
        return;
      }
      isRefreshingRef.current = true;
      void runGuardedFocusRefresh(
        (boardId) =>
          app.callServerTool({
            name: "kanban_get_board",
            arguments: { boardId },
          }),
        {
          getActiveBoardId: () => activeBoardIdRef.current,
          getGeneration: () => viewGenerationRef.current,
          commitRefreshView: (payload) => {
            viewGenerationRef.current += 1;
            activeBoardIdRef.current = payload.activeBoardId;
            setView(payload);
          },
          setErrorMessage,
        },
      ).finally(() => {
        isRefreshingRef.current = false;
      });
    };

    window.addEventListener("focus", syncBoardOnFocus);
    document.addEventListener("visibilitychange", syncBoardOnFocus);
    return () => {
      window.removeEventListener("focus", syncBoardOnFocus);
      document.removeEventListener("visibilitychange", syncBoardOnFocus);
    };
  }, [app, isConnected, applyToolResult]);

  const refreshGitStatus = useCallback(
    async (
      boardIdOverride?: string,
      options?: { notifyOnError?: boolean },
    ): Promise<GitWorkspaceStatus | null> => {
      if (!app) return null;
      const targetBoardId = boardIdOverride ?? activeBoardIdRef.current;
      if (lastGitBoardIdRef.current !== targetBoardId) {
        lastGitBoardIdRef.current = targetBoardId;
        setGitStatus(null);
      }
      const requestSeq = ++gitRequestSeqRef.current;

      const failWith = (message: string): null => {
        if (requestSeq !== gitRequestSeqRef.current) return null;
        setGitStatus({
          available: false,
          workspacePath: null,
          branch: null,
          headSha: null,
          isDirty: false,
          ahead: 0,
          behind: 0,
          modifiedFiles: [],
          recentCommits: [],
          error: message,
        });
        if (options?.notifyOnError) {
          pushToast("Git status error", message, "amber");
        }
        return null;
      };

      try {
        const result = await app.callServerTool({
          name: "git_get_status",
          arguments: targetBoardId
            ? { boardId: targetBoardId, commitLimit: 12 }
            : { commitLimit: 12 },
        });
        if (requestSeq !== gitRequestSeqRef.current) return null;
        if (result.isError) {
          return failWith(extractToolErrorMessage(result));
        }
        const parsed = GitWorkspaceStatusSchema.safeParse(
          result.structuredContent,
        );
        if (parsed.success) {
          setGitStatus(parsed.data);
          return parsed.data;
        }
        return failWith(
          `Unexpected Git status payload: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return failWith(message);
      }
    },
    [app, pushToast],
  );

  useEffect(() => {
    if (!app || !isConnected || !view?.activeBoardId) {
      return;
    }
    void refreshGitStatus(view.activeBoardId);
  }, [
    app,
    isConnected,
    view?.activeBoardId,
    view?.board.workspacePath,
    refreshGitStatus,
  ]);

  const refreshBoard = useCallback(async () => {
    const res = await callTool(
      "kanban_get_board",
      view ? { boardId: view.activeBoardId } : {},
    );
    if (res) {
      void refreshGitStatus(res.activeBoardId);
      pushToast("Synced", "Board reloaded from persistent store.", "teal");
    }
    return res;
  }, [callTool, view, pushToast, refreshGitStatus]);

  const selectBoard = useCallback(
    async (boardId: string) => {
      viewGenerationRef.current += 1;
      activeBoardIdRef.current = boardId;
      return callTool("kanban_get_board", { boardId });
    },
    [callTool],
  );

  const createBoard = useCallback(
    async (input: {
      name: string;
      description?: string;
      workspacePath?: string | null;
      keyPrefix?: string;
      preset?: "simple" | "advanced";
    }) => {
      const res = await callTool("kanban_create_board", input);
      if (res) {
        pushToast("Board created", input.name, "emerald");
      }
      return res;
    },
    [callTool, pushToast],
  );

  const updateBoard = useCallback(
    async (input: {
      boardId: string;
      name?: string;
      description?: string;
      workspacePath?: string | null;
      keyPrefix?: string;
    }) => {
      const res = await callTool("kanban_update_board", input);
      if (res) {
        pushToast("Board updated", input.name ?? "Settings saved.", "teal");
      }
      return res;
    },
    [callTool, pushToast],
  );

  const deleteBoard = useCallback(
    async (boardId: string) => {
      const res = await callTool("kanban_delete_board", { boardId });
      if (res) {
        pushToast("Board deleted", `Switched to "${res.board.name}".`, "slate");
      }
      return res;
    },
    [callTool, pushToast],
  );

  const saveColumns = useCallback(
    async (columns: Column[]) => {
      if (!view) return null;
      const res = await callTool("kanban_save_columns", {
        boardId: view.activeBoardId,
        columns,
      });
      if (res) {
        pushToast("Columns saved", `${columns.length} stages updated.`, "blue");
      }
      return res;
    },
    [callTool, view, pushToast],
  );

  const createCard = useCallback(
    async (input: CreateCardInput) => {
      if (!view) return null;
      const res = await callTool("kanban_create_card", {
        boardId: view.activeBoardId,
        ...input,
      });
      if (res) {
        const label = input.type ?? "task";
        pushToast(
          `${label[0]?.toUpperCase()}${label.slice(1)} created`,
          input.title,
          "teal",
        );
      }
      return res;
    },
    [callTool, view, pushToast],
  );

  const updateCard = useCallback(
    async (input: UpdateCardInput) => {
      if (!view) return null;
      return callTool("kanban_update_card", {
        boardId: view.activeBoardId,
        ...input,
      });
    },
    [callTool, view],
  );

  /** Calls a tool whose result is not a board payload, then reloads the board. */
  const callThenRefresh = useCallback(
    async (name: string, args: Record<string, unknown>) => {
      if (!app || !view) {
        setErrorMessage("Not connected to the Antigravity MCP host yet.");
        return null;
      }
      beginMutation();
      try {
        const result = await app.callServerTool({ name, arguments: args });
        if (result.isError) {
          setErrorMessage(extractToolErrorMessage(result));
          return null;
        }
        return await callTool("kanban_get_board", {
          boardId: view.activeBoardId,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast("Tool error", message, "amber");
        return null;
      } finally {
        endMutation();
      }
    },
    [app, view, beginMutation, endMutation, callTool, pushToast],
  );

  const archiveCard = useCallback(
    async (cardId: string) => {
      if (!view) return null;
      const res = await callThenRefresh("card_archive", {
        boardId: view.activeBoardId,
        cardId,
        actor: "user",
      });
      if (res) {
        pushToast("Card archived", cardId, "slate");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const linkGitToCard = useCallback(
    async (input: LinkGitToCardInput) => {
      if (!app || !view) {
        setErrorMessage("Not connected to the Antigravity MCP host yet.");
        return null;
      }
      const targetBoardId = view.activeBoardId;
      beginMutation();
      try {
        const toolResult = await app.callServerTool({
          name: "git_link_card",
          arguments: {
            boardId: targetBoardId,
            actor: "user",
            ...input,
          },
        });
        if (toolResult.isError) {
          const message = extractToolErrorMessage(toolResult);
          setErrorMessage(message);
          pushToast("Git link error", message, "amber");
          if (activeBoardIdRef.current === targetBoardId) {
            void refreshGitStatus(targetBoardId);
          }
          return null;
        }
        const summaryParsed = GitLinkResultSummarySchema.safeParse(
          toolResult.structuredContent,
        );
        const warnings = summaryParsed.success
          ? (summaryParsed.data.warnings ?? [])
          : [];
        const changed = summaryParsed.success
          ? (summaryParsed.data.changed ?? true)
          : true;

        const notifySuccess = () => {
          if (warnings.length > 0) {
            pushToast("Git context updated", warnings.join(" "), "amber");
          } else if (!changed) {
            pushToast(
              "Git context unchanged",
              `No new Git changes on ${input.cardId}.`,
              "slate",
            );
          } else if (
            input.branch === null ||
            (input.removeCommitShas && input.removeCommitShas.length > 0)
          ) {
            pushToast(
              "Git context updated",
              `Unlinked from ${input.cardId}.`,
              "teal",
            );
          } else {
            pushToast(
              "Git context updated",
              `Linked to ${input.cardId}.`,
              "teal",
            );
          }
        };

        // Do not overwrite a newly selected board if the user switched boards while linking.
        if (activeBoardIdRef.current !== targetBoardId) {
          notifySuccess();
          return null;
        }

        const refreshResult = await app.callServerTool({
          name: "kanban_get_board",
          arguments: { boardId: targetBoardId },
        });
        if (activeBoardIdRef.current !== targetBoardId) {
          notifySuccess();
          return null;
        }

        const refreshed = applyToolResult(refreshResult);
        if (refreshed) {
          notifySuccess();
          void refreshGitStatus(targetBoardId);
        }
        return refreshed;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast("Git link error", message, "amber");
        return null;
      } finally {
        endMutation();
      }
    },
    [
      app,
      view,
      applyToolResult,
      beginMutation,
      endMutation,
      pushToast,
      refreshGitStatus,
    ],
  );

  const convertIdeaToTask = useCallback(
    async (input: ConvertIdeaInput) => {
      if (!view) return null;
      const res = await callThenRefresh("card_convert", {
        boardId: view.activeBoardId,
        ideaId: input.ideaId,
        actor: "user",
        tasks: [
          {
            title: input.title,
            description: input.description,
            priority: input.priority,
            tags: input.tags,
          },
        ],
      });
      if (res) {
        pushToast("Idea converted", `${input.ideaId} → task`, "emerald");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const linkCards = useCallback(
    async (sourceCardId: string, targetCardId: string) => {
      if (!view) return null;
      const res = await callThenRefresh("card_link", {
        boardId: view.activeBoardId,
        sourceCardId,
        targetCardId,
      });
      if (res) {
        pushToast("Cards linked", `${sourceCardId} ↔ ${targetCardId}`, "teal");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const attemptInstructionDelivery = useCallback(
    async (
      instruction: PendingInstruction,
    ): Promise<"delivered" | "queued" | "failed"> => {
      if (!app || !view) return "queued";
      if (!capabilities.canMessage) {
        return "queued";
      }
      const promptText = buildInstructionDispatchPrompt(
        view.board,
        instruction,
      );
      try {
        if (capabilities.canUpdateContext) {
          const ctxRes = await app.updateModelContext({
            content: [{ type: "text", text: promptText }],
          });
          if ("isError" in ctxRes && ctxRes.isError === true) {
            setErrorMessage("Host rejected model context update.");
          }
        }
        const sendRes = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: promptText }],
        });
        if (sendRes.isError) {
          const failRes = await app.callServerTool({
            name: "instruction_fail",
            arguments: {
              boardId: view.activeBoardId,
              instructionId: instruction.id,
              error: "Host rejected message delivery.",
            },
          });
          if (failRes.isError) {
            setErrorMessage(extractToolErrorMessage(failRes));
          }
          return "failed";
        }
        const markRes = await app.callServerTool({
          name: "instruction_mark_delivered",
          arguments: {
            boardId: view.activeBoardId,
            instructionId: instruction.id,
          },
        });
        if (markRes.isError) {
          setErrorMessage(extractToolErrorMessage(markRes));
          return "failed";
        }
        return "delivered";
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const failRes = await app.callServerTool({
          name: "instruction_fail",
          arguments: {
            boardId: view.activeBoardId,
            instructionId: instruction.id,
            error: message,
          },
        });
        if (failRes.isError) {
          setErrorMessage(extractToolErrorMessage(failRes));
        }
        return "failed";
      }
    },
    [app, view, capabilities],
  );

  const sendConversationMessage = useCallback(
    async (input: SendConversationMessageInput) => {
      if (!app || !view) {
        setErrorMessage("Not connected to the Antigravity MCP host yet.");
        return null;
      }
      const trimmed = input.content.trim();
      if (!trimmed) return null;
      const conversationId =
        input.conversationId ??
        (input.cardId ? `card:${input.cardId}` : "project:general");
      beginMutation();
      try {
        const msgResult = await app.callServerTool({
          name: "conversation_add_message",
          arguments: {
            boardId: view.activeBoardId,
            cardId: input.cardId ?? null,
            conversationId,
            authorType: "user",
            content: trimmed,
          },
        });
        if (msgResult.isError) {
          setErrorMessage(extractToolErrorMessage(msgResult));
          return null;
        }

        const shouldDispatch = input.dispatchToAgent !== false;
        if (shouldDispatch) {
          const insResult = await app.callServerTool({
            name: "instruction_queue",
            arguments: {
              boardId: view.activeBoardId,
              taskId: input.cardId ?? null,
              conversationId,
              content: trimmed,
              actor: "user",
            },
          });
          if (insResult.isError) {
            pushToast(
              "Queue error",
              extractToolErrorMessage(insResult),
              "amber",
            );
          } else {
            const parsed = InstructionToolResultSchema.safeParse(
              insResult.structuredContent,
            );
            if (parsed.success) {
              const delivery = await attemptInstructionDelivery(
                parsed.data.instruction,
              );
              if (delivery === "delivered") {
                pushToast(
                  "Message sent & delivered",
                  "Waiting for agent acknowledgement.",
                  "teal",
                );
              } else if (delivery === "queued") {
                pushToast(
                  "Message saved & queued",
                  "Agent unavailable — instruction queued for MCP fetch.",
                  "amber",
                );
              } else {
                pushToast(
                  "Delivery failed",
                  "Instruction marked failed; you can retry from the queue.",
                  "amber",
                );
              }
            }
          }
        } else {
          pushToast("Message saved", conversationId, "slate");
        }

        return await callTool("kanban_get_board", {
          boardId: view.activeBoardId,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast("Message error", message, "amber");
        return null;
      } finally {
        endMutation();
      }
    },
    [
      app,
      view,
      attemptInstructionDelivery,
      beginMutation,
      endMutation,
      callTool,
      pushToast,
    ],
  );

  const queueInstruction = useCallback(
    async (input: QueueInstructionInput) => {
      if (!app || !view) {
        setErrorMessage("Not connected to the Antigravity MCP host yet.");
        return null;
      }
      const trimmed = input.content.trim();
      if (!trimmed) return null;
      beginMutation();
      try {
        const insResult = await app.callServerTool({
          name: "instruction_queue",
          arguments: {
            boardId: view.activeBoardId,
            taskId: input.taskId ?? null,
            conversationId: input.conversationId ?? null,
            content: trimmed,
            actor: "user",
          },
        });
        if (insResult.isError) {
          setErrorMessage(extractToolErrorMessage(insResult));
          return null;
        }
        const parsed = InstructionToolResultSchema.safeParse(
          insResult.structuredContent,
        );
        if (parsed.success && input.attemptDelivery) {
          const delivery = await attemptInstructionDelivery(
            parsed.data.instruction,
          );
          if (delivery === "delivered") {
            pushToast(
              "Instruction delivered",
              parsed.data.instruction.id,
              "teal",
            );
          } else if (delivery === "failed") {
            pushToast(
              "Delivery failed",
              "Instruction saved as failed; retry when agent is ready.",
              "amber",
            );
          } else {
            pushToast(
              "Instruction queued",
              "Agent unavailable — queued for MCP fetch.",
              "amber",
            );
          }
        } else {
          pushToast(
            "Instruction queued",
            "Saved as Queued for the agent to fetch via MCP.",
            "amber",
          );
        }

        return await callTool("kanban_get_board", {
          boardId: view.activeBoardId,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast("Queue error", message, "amber");
        return null;
      } finally {
        endMutation();
      }
    },
    [
      app,
      view,
      attemptInstructionDelivery,
      beginMutation,
      endMutation,
      callTool,
      pushToast,
    ],
  );

  const retryInstruction = useCallback(
    async (instructionId: string, options?: { force?: boolean }) => {
      if (!app || !view) return null;
      const instruction = view.board.pendingInstructions.find(
        (ins) => ins.id === instructionId,
      );
      if (!instruction) return null;
      if (
        !options?.force &&
        instruction.nextRetryAt &&
        Date.parse(instruction.nextRetryAt) > Date.now()
      ) {
        pushToast(
          "Retry cooldown active",
          `Retry available at ${new Date(instruction.nextRetryAt).toLocaleTimeString()} (use Force retry to override).`,
          "amber",
        );
        return null;
      }
      beginMutation();
      try {
        if (!capabilities.canMessage) {
          pushToast(
            "Agent unavailable",
            "Instruction remains queued until an agent fetches it via MCP.",
            "amber",
          );
          return null;
        }
        const delivery = await attemptInstructionDelivery(instruction);
        if (delivery === "delivered") {
          pushToast("Instruction delivered", instruction.id, "teal");
        } else {
          pushToast("Retry failed", instruction.id, "amber");
        }
        return await callTool("kanban_get_board", {
          boardId: view.activeBoardId,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast("Retry error", message, "amber");
        return null;
      } finally {
        endMutation();
      }
    },
    [
      app,
      view,
      capabilities.canMessage,
      attemptInstructionDelivery,
      beginMutation,
      endMutation,
      callTool,
      pushToast,
    ],
  );

  const acknowledgeInstruction = useCallback(
    async (instructionId: string) => {
      if (!view) return null;
      const res = await callThenRefresh("instruction_acknowledge", {
        boardId: view.activeBoardId,
        instructionId,
        actor: "user",
      });
      if (res) {
        pushToast("Instruction acknowledged", instructionId, "emerald");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const proposeDecision = useCallback(
    async (input: ProposeDecisionInput) => {
      if (!view) return null;
      const res = await callThenRefresh("knowledge_propose_decision", {
        boardId: view.activeBoardId,
        title: input.title,
        description: input.description ?? "",
        rationale: input.rationale ?? "",
        ...(input.category ? { category: input.category } : {}),
        proposedBy: "user",
        tags: input.tags ?? [],
      });
      if (res) {
        pushToast("Decision proposed", input.title, "violet");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const approveDecision = useCallback(
    async (decisionId: string) => {
      if (!view) return null;
      const res = await callThenRefresh("knowledge_approve_decision", {
        boardId: view.activeBoardId,
        decisionId,
        approvedBy: "user",
      });
      if (res) {
        pushToast("Decision approved", decisionId, "emerald");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const rejectDecision = useCallback(
    async (decisionId: string) => {
      if (!view) return null;
      const res = await callThenRefresh("knowledge_reject_decision", {
        boardId: view.activeBoardId,
        decisionId,
        rejectedBy: "user",
      });
      if (res) {
        pushToast("Decision rejected", decisionId, "amber");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const supersedeDecision = useCallback(
    async (decisionId: string, supersededById: string) => {
      if (!view) return null;
      const res = await callThenRefresh("knowledge_supersede_decision", {
        boardId: view.activeBoardId,
        decisionId,
        supersededById,
      });
      if (res) {
        pushToast(
          "Decision superseded",
          `${decisionId} → ${supersededById}`,
          "slate",
        );
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const approveAgentRun = useCallback(
    async (runId: string) => {
      if (!view) return null;
      const res = await callThenRefresh("agent_approve_run", {
        boardId: view.activeBoardId,
        runId,
      });
      if (res) {
        pushToast("Agent run approved", runId, "emerald");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const failAgentRun = useCallback(
    async (runId: string, reason = "Cancelled by user") => {
      if (!view) return null;
      const res = await callThenRefresh("agent_complete_run", {
        boardId: view.activeBoardId,
        runId,
        status: "failed",
        summary: reason,
        error: reason,
        autoAdvance: false,
      });
      if (res) {
        pushToast("Agent run closed", runId, "amber");
      }
      return res;
    },
    [view, callThenRefresh, pushToast],
  );

  const requestAgentRunChanges = useCallback(
    async (input: RequestRunChangesInput) => {
      const trimmed = input.feedback.trim();
      if (!trimmed) return null;
      return sendConversationMessage({
        cardId: input.taskId,
        conversationId: input.conversationId ?? `card:${input.taskId}`,
        content: `[Changes requested on run ${input.runId}]\n${trimmed}`,
        dispatchToAgent: true,
      });
    },
    [sendConversationMessage],
  );

  const moveCard = useCallback(
    async (cardId: string, targetColumnId: string, targetOrder?: number) => {
      if (!view) return null;
      const targetCol = view.board.columns.find((c) => c.id === targetColumnId);
      const res = await callTool("kanban_move_card", {
        boardId: view.activeBoardId,
        cardId,
        targetColumnId,
        ...(targetOrder !== undefined ? { targetOrder } : {}),
      });
      if (res && targetCol) {
        pushToast(
          `${cardId} → ${targetCol.title}`,
          targetCol.action
            ? `Action ready: ${targetCol.action.label}`
            : "Moved",
          targetCol.color,
        );
      }
      return res;
    },
    [callTool, view, pushToast],
  );

  const deleteCard = useCallback(
    async (cardId: string) => {
      if (!view) return null;
      const res = await callTool("kanban_delete_card", {
        boardId: view.activeBoardId,
        cardId,
      });
      if (res) {
        pushToast("Card removed", `${cardId} deleted from board.`, "slate");
      }
      return res;
    },
    [callTool, view, pushToast],
  );

  const runColumnAction = useCallback(
    async (card: Card, targetOverride?: AgentTarget) => {
      if (!view || !app) return;
      const column = view.board.columns.find((c) => c.id === card.columnId);
      if (!column || !column.action) {
        pushToast(
          "No action configured",
          `Configure an action for "${column?.title ?? card.columnId}" in the Actions tab.`,
          "slate",
        );
        return;
      }

      setBusyCardId(card.id);
      try {
        if (column.action.kind === "shell_command") {
          const result = await app.callServerTool({
            name: "kanban_run_shell_action",
            arguments: { boardId: view.activeBoardId, cardId: card.id },
          });
          const updated = applyToolResult(result);
          if (updated) {
            const latestRun = updated.board.actionHistory[0];
            const succeeded = latestRun?.status === "success";
            pushToast(
              `${succeeded ? "Success" : "Failed"} · ${column.action.label}`,
              latestRun?.summary ?? "Shell command finished.",
              succeeded ? "emerald" : "amber",
            );
          }
          return;
        }

        let queuedRunId: string | null = null;
        if (card.type === "task") {
          try {
            const queuedRes = await app.callServerTool({
              name: "agent_start_run",
              arguments: {
                boardId: view.activeBoardId,
                taskId: card.id,
                status: "queued",
                autoAdvance: false,
                summary: `${column.title}: ${column.action.label}`,
              },
            });
            const structuredRun = (
              queuedRes.structuredContent as
                { run?: { id?: unknown } } | undefined
            )?.run;
            if (typeof structuredRun?.id === "string") {
              queuedRunId = structuredRun.id;
            }
          } catch {
            // Non-fatal: still dispatch prompt even if pre-queuing failed.
          }
        }

        const renderedPrompt = renderActionTemplate(
          column.action.promptTemplate,
          {
            board: view.board,
            column,
            card,
            runId: queuedRunId,
          },
        );
        const effectiveTarget: AgentTarget =
          targetOverride ?? column.action.target;
        const needsMessage =
          effectiveTarget === "current" || effectiveTarget === "new";
        const needsContext = effectiveTarget === "context_only";

        if (
          (needsMessage && !capabilities.canMessage) ||
          (needsContext && !capabilities.canUpdateContext)
        ) {
          try {
            await navigator.clipboard.writeText(renderedPrompt);
            pushToast(
              "Prompt copied (global view)",
              "Open Kanban inside a conversation's side pane to dispatch directly to the agent.",
              "amber",
            );
          } catch {
            setErrorMessage(
              "Agent dispatch requires the conversation side pane, and clipboard write was blocked.",
            );
          }
          return;
        }

        let summary = "";
        let conversationId: string | null = null;

        if (effectiveTarget === "context_only") {
          const ctxResult = await app.updateModelContext({
            content: [{ type: "text", text: renderedPrompt }],
          });
          if ("isError" in ctxResult && ctxResult.isError === true) {
            throw new Error("Host rejected model context update.");
          }
          summary = "Attached as pending model context pill";
        } else if (effectiveTarget === "new") {
          const hostClient = app as unknown as AntigravityHostClient;
          const response = await hostClient.request(
            {
              method: "ui/message",
              params: {
                role: "user",
                content: [{ type: "text", text: renderedPrompt }],
                _meta: { "com.google.antigravity/message": { target: "new" } },
              },
            },
            SendMessageResponseSchema,
          );
          if (response.isError) {
            throw new Error("Host rejected background conversation message.");
          }
          const parsedMeta = AntigravityMessageMetaSchema.safeParse(
            response._meta,
          );
          conversationId = parsedMeta.success
            ? (parsedMeta.data["com.google.antigravity/message"]
                ?.conversationId ?? null)
            : null;
          summary = conversationId
            ? `Launched background conversation (${conversationId})`
            : "Launched background conversation";
        } else {
          const response = await app.sendMessage({
            role: "user",
            content: [{ type: "text", text: renderedPrompt }],
          });
          if (response.isError) {
            throw new Error("Host rejected conversation message.");
          }
          summary = "Sent to active conversation";
        }

        const recordRes = await callTool("kanban_record_action_run", {
          boardId: view.activeBoardId,
          cardId: card.id,
          columnId: column.id,
          columnTitle: column.title,
          actionKind: "agent_prompt",
          actionLabel: column.action.label,
          status: "dispatched",
          summary,
          output: renderedPrompt,
          conversationId,
        });

        if (recordRes) {
          pushToast(
            `Agent · ${column.action.label} (${card.id})`,
            summary,
            column.color,
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast("Action failed", message, "amber");
      } finally {
        setBusyCardId(null);
      }
    },
    [view, app, capabilities, applyToolResult, callTool, pushToast],
  );

  const openLinkedFile = useCallback(
    async (filePath: string) => {
      if (!app || !view) return;
      const uri = buildFileUri(filePath, view.board.workspacePath);
      try {
        const hostClient = app as unknown as AntigravityHostClient;
        const result = await hostClient.request(
          {
            method: "com.google.antigravity/toggle-aux-pane",
            params: { tabType: "fileView", uri },
          },
          ToggleAuxPaneResponseSchema,
        );
        if (result.isError) {
          pushToast(
            "Cannot open file",
            `Set workspacePath or open from a conversation side pane (${filePath}).`,
            "amber",
          );
        } else {
          pushToast("Opened file", filePath, "cyan");
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        pushToast("File view unavailable", message, "amber");
      }
    },
    [app, view, pushToast],
  );

  return {
    view,
    gitStatus,
    isConnected,
    isMutating,
    busyCardId,
    capabilities,
    errorMessage,
    clearError: () => setErrorMessage(null),
    toasts,
    dismissToast,
    refreshBoard,
    refreshGitStatus,
    selectBoard,
    createBoard,
    updateBoard,
    deleteBoard,
    saveColumns,
    createCard,
    updateCard,
    archiveCard,
    convertIdeaToTask,
    linkCards,
    linkGitToCard,
    sendConversationMessage,
    queueInstruction,
    retryInstruction,
    acknowledgeInstruction,
    proposeDecision,
    approveDecision,
    rejectDecision,
    supersedeDecision,
    approveAgentRun,
    failAgentRun,
    requestAgentRunChanges,
    moveCard,
    deleteCard,
    runColumnAction,
    openLinkedFile,
  };
}
