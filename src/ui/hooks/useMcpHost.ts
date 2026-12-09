import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  KanbanViewPayloadSchema,
  type KanbanViewPayload,
  type StageColor,
} from "../../shared/types.js";
import {
  buildFileUri,
  extractToolErrorMessage,
  ToggleAuxPaneResponseSchema,
  type AntigravityHostClient,
  type HostCapabilityFlags,
  type ToastItem,
} from "./kanbanHookTypes.js";

export interface BoardMutationOptions {
  /** Calls `kanban_get_board` after the tool succeeds (for entity-scoped tools). */
  refreshAfter?: boolean;
  /** Guard against board switches while the request is in flight. */
  expectedBoardId?: string;
  /** Toast title when an error occurs (defaults to "Tool error"). */
  errorToastTitle?: string;
}

export function useMcpHost() {
  const [view, setView] = useState<KanbanViewPayload | null>(null);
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

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const activeBoardIdRef = useRef<string | undefined>(undefined);
  activeBoardIdRef.current = view?.activeBoardId;
  const viewGenerationRef = useRef(0);
  const inFlightDirectCallsRef = useRef(0);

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

  const commitView = useCallback((payload: KanbanViewPayload) => {
    viewGenerationRef.current += 1;
    activeBoardIdRef.current = payload.activeBoardId;
    setErrorMessage(null);
    setView(payload);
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
      commitView(parsed.data);
      return parsed.data;
    },
    [commitView],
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
          commitView(parsed.data);
          return;
        }
        // Suppress redundant refresh if an explicit UI mutation is already refreshing.
        if (inFlightDirectCallsRef.current > 0) {
          return;
        }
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

  /**
   * Executes a server tool call with unified mutation tracking, error handling,
   * and optional post-call board refresh.
   */
  const executeToolCall = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
      options?: { errorToastTitle?: string },
    ): Promise<CallToolResult | null> => {
      if (!app) {
        setErrorMessage("Not connected to the Antigravity MCP host yet.");
        return null;
      }
      inFlightDirectCallsRef.current += 1;
      beginMutation();
      try {
        const result = await app.callServerTool({ name, arguments: args });
        if (result.isError) {
          const message = extractToolErrorMessage(result);
          setErrorMessage(message);
          if (options?.errorToastTitle) {
            pushToast(options.errorToastTitle, message, "amber");
          }
          return null;
        }
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast(options?.errorToastTitle ?? "Tool error", message, "amber");
        return null;
      } finally {
        inFlightDirectCallsRef.current = Math.max(
          0,
          inFlightDirectCallsRef.current - 1,
        );
        endMutation();
      }
    },
    [app, beginMutation, endMutation, pushToast],
  );

  /**
   * Runs a board-mutating tool and returns the updated KanbanViewPayload,
   * refreshing via `kanban_get_board` when `refreshAfter` is set.
   */
  const runBoardMutation = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
      options?: BoardMutationOptions,
    ): Promise<KanbanViewPayload | null> => {
      if (!app) {
        setErrorMessage("Not connected to the Antigravity MCP host yet.");
        return null;
      }
      inFlightDirectCallsRef.current += 1;
      beginMutation();
      try {
        const result = await app.callServerTool({ name, arguments: args });
        if (result.isError) {
          const message = extractToolErrorMessage(result);
          setErrorMessage(message);
          if (options?.errorToastTitle) {
            pushToast(options.errorToastTitle, message, "amber");
          }
          return null;
        }
        if (
          options?.expectedBoardId &&
          activeBoardIdRef.current !== options.expectedBoardId
        ) {
          return null;
        }
        if (!options?.refreshAfter) {
          return applyToolResult(result);
        }
        const targetBoardId =
          options.expectedBoardId ?? activeBoardIdRef.current;
        const refreshResult = await app.callServerTool({
          name: "kanban_get_board",
          arguments: targetBoardId ? { boardId: targetBoardId } : {},
        });
        if (
          options.expectedBoardId &&
          activeBoardIdRef.current !== options.expectedBoardId
        ) {
          return null;
        }
        return applyToolResult(refreshResult);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast(options?.errorToastTitle ?? "Tool error", message, "amber");
        return null;
      } finally {
        inFlightDirectCallsRef.current = Math.max(
          0,
          inFlightDirectCallsRef.current - 1,
        );
        endMutation();
      }
    },
    [app, applyToolResult, beginMutation, endMutation, pushToast],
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
    app,
    view,
    setView,
    commitView,
    isConnected,
    isMutating,
    capabilities,
    errorMessage,
    setErrorMessage,
    clearError: useCallback(() => setErrorMessage(null), []),
    toasts,
    pushToast,
    dismissToast,
    activeBoardIdRef,
    viewGenerationRef,
    beginMutation,
    endMutation,
    inFlightDirectCallsRef,
    applyToolResult,
    executeToolCall,
    runBoardMutation,
    openLinkedFile,
  };
}

export type McpHostContext = ReturnType<typeof useMcpHost>;
