import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { renderActionTemplate } from "../../shared/template.js";
import {
  KanbanViewPayloadSchema,
  type AgentTarget,
  type Card,
  type CardPriority,
  type CardType,
  type ChecklistItem,
  type Column,
  type IdeaStatus,
  type KanbanViewPayload,
  type NoteStatus,
  type StageColor,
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
  blocked?: boolean;
  blockerReason?: string | null;
}

export interface ConvertIdeaInput {
  ideaId: string;
  title: string;
  description?: string;
  priority: CardPriority;
  tags: string[];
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

export function useKanbanApp() {
  const [view, setView] = useState<KanbanViewPayload | null>(null);
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>(
    undefined,
  );
  const [isMutating, setIsMutating] = useState(false);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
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
    appInfo: { name: "Kanban Gravity", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (appInstance) => {
      appInstance.ontoolinput = () => {
        setIsMutating(true);
      };
      appInstance.ontoolresult = (result) => {
        setIsMutating(false);
        applyToolResult(result);
      };
      appInstance.ontoolcancelled = (params) => {
        setIsMutating(false);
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
      setIsMutating(true);
      try {
        const result = await app.callServerTool({ name, arguments: args });
        return applyToolResult(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast("Tool error", message, "amber");
        return null;
      } finally {
        setIsMutating(false);
      }
    },
    [app, applyToolResult, pushToast],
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

  const refreshBoard = useCallback(async () => {
    const res = await callTool(
      "kanban_get_board",
      view ? { boardId: view.activeBoardId } : {},
    );
    if (res) {
      pushToast("Synced", "Board reloaded from persistent store.", "teal");
    }
    return res;
  }, [callTool, view, pushToast]);

  const selectBoard = useCallback(
    async (boardId: string) => callTool("kanban_get_board", { boardId }),
    [callTool],
  );

  const createBoard = useCallback(
    async (input: {
      name: string;
      description?: string;
      workspacePath?: string | null;
      keyPrefix?: string;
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
      setIsMutating(true);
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
        setIsMutating(false);
      }
    },
    [app, view, callTool, pushToast],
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

        const renderedPrompt = renderActionTemplate(
          column.action.promptTemplate,
          {
            board: view.board,
            column,
            card,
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

        await callTool("kanban_record_action_run", {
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

        pushToast(
          `Agent · ${column.action.label} (${card.id})`,
          summary,
          column.color,
        );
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
    isConnected,
    isMutating,
    busyCardId,
    capabilities,
    errorMessage,
    clearError: () => setErrorMessage(null),
    toasts,
    dismissToast,
    refreshBoard,
    selectBoard,
    createBoard,
    updateBoard,
    deleteBoard,
    saveColumns,
    createCard,
    updateCard,
    archiveCard,
    convertIdeaToTask,
    moveCard,
    deleteCard,
    runColumnAction,
    openLinkedFile,
  };
}
