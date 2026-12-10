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

export interface MutationSuccessToast {
  title: string;
  detail: string;
  tone?: StageColor;
}

export interface BoardMutationOptions {
  /** Calls `kanban_get_board` after the tool succeeds (for entity-scoped tools). */
  refreshAfter?: boolean;
  /** Guard against board switches while the request is in flight. */
  expectedBoardId?: string;
  /** Toast title when an error occurs (defaults to "Tool error"). */
  errorToastTitle?: string;
  /** Auto-inject `boardId: activeBoardIdRef.current` when `args.boardId` is omitted. */
  injectBoardId?: boolean;
  /** Optional toast shown when the mutation succeeds and is not discarded. */
  successToast?: MutationSuccessToast;
}

export interface GuardedBoardMutationDeps {
  callServerTool: (params: {
    name: string;
    arguments: Record<string, unknown>;
  }) => Promise<CallToolResult>;
  getActiveBoardId: () => string | undefined;
  applyToolResult: (result: CallToolResult) => KanbanViewPayload | null;
  setErrorMessage: (message: string) => void;
  pushToast: (title: string, detail: string, tone?: StageColor) => void;
}

/**
 * Execute a board mutation while discarding stale responses/errors if the user
 * switched away from the mutation's target board while the request was in flight.
 */
export async function runGuardedBoardMutation(
  name: string,
  args: Record<string, unknown>,
  options: BoardMutationOptions | undefined,
  deps: GuardedBoardMutationDeps,
): Promise<KanbanViewPayload | null> {
  const currentBoardId = deps.getActiveBoardId();
  const resolvedArgs =
    options?.injectBoardId && args.boardId === undefined && currentBoardId
      ? { boardId: currentBoardId, ...args }
      : args;

  const expectedBoardId =
    options?.expectedBoardId ??
    (name !== "kanban_get_board" && typeof resolvedArgs.boardId === "string"
      ? resolvedArgs.boardId
      : undefined);

  const isStaleBoard = () =>
    Boolean(expectedBoardId && deps.getActiveBoardId() !== expectedBoardId);

  let result: CallToolResult;
  try {
    result = await deps.callServerTool({
      name,
      arguments: resolvedArgs,
    });
  } catch (err) {
    if (isStaleBoard()) {
      return null;
    }
    throw err;
  }

  if (isStaleBoard()) {
    return null;
  }

  if (result.isError) {
    const message = extractToolErrorMessage(result);
    deps.setErrorMessage(message);
    if (options?.errorToastTitle) {
      deps.pushToast(options.errorToastTitle, message, "amber");
    }
    return null;
  }

  let nextView: KanbanViewPayload | null;
  if (!options?.refreshAfter) {
    nextView = deps.applyToolResult(result);
  } else {
    const targetBoardId = expectedBoardId ?? deps.getActiveBoardId();
    let refreshResult: CallToolResult;
    try {
      refreshResult = await deps.callServerTool({
        name: "kanban_get_board",
        arguments: targetBoardId ? { boardId: targetBoardId } : {},
      });
    } catch (err) {
      if (isStaleBoard()) {
        return null;
      }
      throw err;
    }
    if (isStaleBoard()) {
      return null;
    }
    nextView = deps.applyToolResult(refreshResult);
  }

  if (nextView && options?.successToast) {
    deps.pushToast(
      options.successToast.title,
      options.successToast.detail,
      options.successToast.tone ?? "teal",
    );
  }
  return nextView;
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
   * Shared tracked execution wrapper for server tool calls and board mutations.
   * Handles `!app` guard, `inFlightDirectCallsRef` / `pendingMutations` tracking,
   * and error/toast reporting.
   */
  const runTrackedTool = useCallback(
    async <T>(
      errorToastTitle: string | undefined,
      runner: (connectedApp: NonNullable<typeof app>) => Promise<T | null>,
    ): Promise<T | null> => {
      if (!app) {
        setErrorMessage("Not connected to the Antigravity MCP host yet.");
        return null;
      }
      inFlightDirectCallsRef.current += 1;
      beginMutation();
      try {
        return await runner(app);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMessage(message);
        pushToast(errorToastTitle ?? "Tool error", message, "amber");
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

  const callToolChecked = useCallback(
    async (
      connectedApp: NonNullable<typeof app>,
      name: string,
      args: Record<string, unknown>,
      errorToastTitle?: string,
    ): Promise<CallToolResult | null> => {
      const result = await connectedApp.callServerTool({
        name,
        arguments: args,
      });
      if (result.isError) {
        const message = extractToolErrorMessage(result);
        setErrorMessage(message);
        if (errorToastTitle) {
          pushToast(errorToastTitle, message, "amber");
        }
        return null;
      }
      return result;
    },
    [pushToast],
  );

  /**
   * Executes a server tool call with unified mutation tracking and error handling.
   */
  const executeToolCall = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
      options?: { errorToastTitle?: string },
    ): Promise<CallToolResult | null> =>
      runTrackedTool(options?.errorToastTitle, (connectedApp) =>
        callToolChecked(connectedApp, name, args, options?.errorToastTitle),
      ),
    [runTrackedTool, callToolChecked],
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
    ): Promise<KanbanViewPayload | null> =>
      runTrackedTool(options?.errorToastTitle, (connectedApp) =>
        runGuardedBoardMutation(name, args, options, {
          callServerTool: (params) => connectedApp.callServerTool(params),
          getActiveBoardId: () => activeBoardIdRef.current,
          applyToolResult,
          setErrorMessage,
          pushToast,
        }),
      ),
    [runTrackedTool, applyToolResult, pushToast],
  );

  const renderedBoardId = view?.activeBoardId ?? null;

  /**
   * Runs an entity-scoped mutation against the rendered board, refreshes the
   * board, and optionally displays a success toast.
   */
  const mutateAndRefresh = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
      successToast?: MutationSuccessToast,
    ): Promise<KanbanViewPayload | null> => {
      const boardId =
        typeof args.boardId === "string" && args.boardId.length > 0
          ? args.boardId
          : renderedBoardId;
      if (!boardId) {
        return null;
      }
      return runBoardMutation(
        name,
        { boardId, ...args },
        {
          injectBoardId: true,
          refreshAfter: true,
          expectedBoardId: boardId,
          ...(successToast ? { successToast } : {}),
        },
      );
    },
    [renderedBoardId, runBoardMutation],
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
    mutateAndRefresh,
    openLinkedFile,
  };
}

export type McpHostContext = ReturnType<typeof useMcpHost>;
