import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  GitWorkspaceStatusSchema,
  type GitWorkspaceStatus,
} from "../../shared/types.js";
import {
  extractToolErrorMessage,
  type LinkGitToCardInput,
} from "./kanbanHookTypes.js";
import type { McpHostContext } from "./useMcpHost.js";

const GitLinkResultSummarySchema = z
  .object({
    changed: z.boolean().optional(),
    warnings: z.array(z.string()).optional(),
  })
  .passthrough();

export function useGitStatus(host: McpHostContext) {
  const {
    app,
    view,
    isConnected,
    activeBoardIdRef,
    pushToast,
    executeToolCall,
    runBoardMutation,
  } = host;

  const [gitStatus, setGitStatus] = useState<GitWorkspaceStatus | null>(null);
  const lastGitBoardIdRef = useRef<string | undefined>(undefined);
  const gitRequestSeqRef = useRef(0);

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
    [app, activeBoardIdRef, pushToast],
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

  const linkGitToCard = useCallback(
    async (input: LinkGitToCardInput) => {
      if (!view) return null;
      const targetBoardId = view.activeBoardId;
      const toolResult = await executeToolCall(
        "git_link_card",
        {
          boardId: targetBoardId,
          actor: "user",
          ...input,
        },
        { errorToastTitle: "Git link error" },
      );

      if (!toolResult) {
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

      if (activeBoardIdRef.current !== targetBoardId) {
        notifySuccess();
        return null;
      }

      const refreshed = await runBoardMutation(
        "kanban_get_board",
        { boardId: targetBoardId },
        { expectedBoardId: targetBoardId },
      );
      if (refreshed) {
        notifySuccess();
        void refreshGitStatus(targetBoardId);
      } else if (activeBoardIdRef.current !== targetBoardId) {
        notifySuccess();
      }
      return refreshed;
    },
    [
      view,
      activeBoardIdRef,
      executeToolCall,
      runBoardMutation,
      pushToast,
      refreshGitStatus,
    ],
  );

  return {
    gitStatus,
    refreshGitStatus,
    linkGitToCard,
  };
}
