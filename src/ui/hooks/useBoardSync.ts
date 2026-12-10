import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useCallback, useEffect, useRef } from "react";
import {
  KanbanViewPayloadSchema,
  PickWorkspaceResultSchema,
  type Column,
  type KanbanViewPayload,
} from "../../shared/types.js";
import type { McpHostContext } from "./useMcpHost.js";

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
    tracker.getActiveBoardId() === requestedBoardId &&
    tracker.getGeneration() === startGeneration;

  try {
    const res = await fetcher(requestedBoardId);
    if (!isCurrent()) {
      return false;
    }
    if (res.isError || !res.structuredContent) {
      return false;
    }
    const parsed = KanbanViewPayloadSchema.safeParse(res.structuredContent);
    if (!parsed.success || parsed.data.activeBoardId !== requestedBoardId) {
      return false;
    }
    if (!isCurrent()) {
      return false;
    }
    tracker.commitRefreshView(parsed.data);
    return true;
  } catch (err) {
    if (!isCurrent()) {
      return false;
    }
    const msg = err instanceof Error ? err.message : String(err);
    tracker.setErrorMessage(`Focus refresh failed: ${msg}`);
    return false;
  }
}

export interface BoardSelectionGuards {
  getLastCommittedBoardId: () => string | undefined;
  setActiveBoardId: (boardId: string | undefined) => void;
  nextGeneration: () => number;
  getGeneration: () => number;
}

/**
 * Selects a target board while guarding `activeBoardId` against failed loads.
 * If the request fails (returns `null` or throws) while still the latest
 * selection/commit generation, restores `activeBoardId` to the last committed board.
 */
export async function runGuardedBoardSelection(
  boardId: string,
  fetchBoard: () => Promise<KanbanViewPayload | null>,
  guards: BoardSelectionGuards,
): Promise<KanbanViewPayload | null> {
  const selectionGeneration = guards.nextGeneration();
  guards.setActiveBoardId(boardId);
  try {
    const result = await fetchBoard();
    if (!result && guards.getGeneration() === selectionGeneration) {
      guards.setActiveBoardId(guards.getLastCommittedBoardId());
    }
    return result;
  } catch (error) {
    if (guards.getGeneration() === selectionGeneration) {
      guards.setActiveBoardId(guards.getLastCommittedBoardId());
    }
    throw error;
  }
}

export function useBoardSync(
  host: McpHostContext,
  onAfterRefresh?: (boardId: string) => void,
) {
  const {
    app,
    view,
    setView,
    isConnected,
    activeBoardIdRef,
    viewGenerationRef,
    setErrorMessage,
    pushToast,
    runBoardMutation,
  } = host;
  const isRefreshingRef = useRef(false);
  const lastCommittedBoardIdRef = useRef<string | undefined>(undefined);
  lastCommittedBoardIdRef.current = view?.activeBoardId;

  // Initial hydration once connected to the host.
  useEffect(() => {
    if (!app || !isConnected || view !== null) {
      return;
    }
    const timer = window.setTimeout(() => {
      void runBoardMutation("kanban_get_board", {});
    }, 150);
    return () => window.clearTimeout(timer);
  }, [app, isConnected, view, runBoardMutation]);

  // Background refresh on window focus / tab visibility change.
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
            lastCommittedBoardIdRef.current = payload.activeBoardId;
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
  }, [
    app,
    isConnected,
    activeBoardIdRef,
    viewGenerationRef,
    setView,
    setErrorMessage,
  ]);

  const refreshBoard = useCallback(async () => {
    const res = await runBoardMutation(
      "kanban_get_board",
      view ? { boardId: view.activeBoardId } : {},
    );
    if (res) {
      onAfterRefresh?.(res.activeBoardId);
      pushToast("Synced", "Board reloaded from persistent store.", "teal");
    }
    return res;
  }, [runBoardMutation, view, onAfterRefresh, pushToast]);

  const selectBoard = useCallback(
    async (boardId: string) =>
      runGuardedBoardSelection(
        boardId,
        () => runBoardMutation("kanban_get_board", { boardId }),
        {
          getLastCommittedBoardId: () => lastCommittedBoardIdRef.current,
          setActiveBoardId: (nextId) => {
            activeBoardIdRef.current = nextId;
          },
          nextGeneration: () => {
            viewGenerationRef.current += 1;
            return viewGenerationRef.current;
          },
          getGeneration: () => viewGenerationRef.current,
        },
      ),
    [runBoardMutation, viewGenerationRef, activeBoardIdRef],
  );

  const createBoard = useCallback(
    async (input: {
      name: string;
      description?: string;
      workspacePath?: string | null;
      keyPrefix?: string;
      preset?: "simple" | "advanced";
    }) => {
      const res = await runBoardMutation("kanban_create_board", input);
      if (res) {
        pushToast("Board created", input.name, "emerald");
      }
      return res;
    },
    [runBoardMutation, pushToast],
  );

  const updateBoard = useCallback(
    async (input: {
      boardId: string;
      name?: string;
      description?: string;
      workspacePath?: string | null;
      keyPrefix?: string;
    }) => {
      const res = await runBoardMutation("kanban_update_board", input);
      if (res) {
        pushToast("Board updated", input.name ?? "Settings saved.", "teal");
      }
      return res;
    },
    [runBoardMutation, pushToast],
  );

  const deleteBoard = useCallback(
    async (boardId: string) => {
      const res = await runBoardMutation("kanban_delete_board", { boardId });
      if (res) {
        pushToast("Board deleted", `Switched to "${res.board.name}".`, "slate");
      }
      return res;
    },
    [runBoardMutation, pushToast],
  );

  const saveColumns = useCallback(
    async (columns: Column[]) => {
      if (!view) return null;
      const res = await runBoardMutation("kanban_save_columns", {
        boardId: view.activeBoardId,
        columns,
      });
      if (res) {
        pushToast("Columns saved", `${columns.length} stages updated.`, "blue");
      }
      return res;
    },
    [runBoardMutation, view, pushToast],
  );

  const pickWorkspace = useCallback(async (): Promise<{
    path: string | null;
    cancelled: boolean;
    error?: string;
  }> => {
    if (!app) {
      return {
        path: null,
        cancelled: false,
        error: "MCP host is not connected.",
      };
    }
    try {
      const result = await app.callServerTool({
        name: "kanban_pick_workspace",
        arguments: {},
      });
      if (result.isError) {
        const text =
          result.content?.find((c) => c.type === "text")?.text ??
          "Failed to open folder picker.";
        return { path: null, cancelled: false, error: text };
      }
      const parsed = PickWorkspaceResultSchema.safeParse(
        result.structuredContent,
      );
      if (!parsed.success) {
        return {
          path: null,
          cancelled: false,
          error: "Unexpected folder picker response.",
        };
      }
      return parsed.data;
    } catch (err) {
      return {
        path: null,
        cancelled: false,
        error:
          err instanceof Error ? err.message : "Failed to open folder picker.",
      };
    }
  }, [app]);

  return {
    refreshBoard,
    selectBoard,
    createBoard,
    updateBoard,
    deleteBoard,
    saveColumns,
    pickWorkspace,
  };
}
