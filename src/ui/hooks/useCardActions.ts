import { useCallback, useState } from "react";
import { renderActionTemplate } from "../../shared/template.js";
import type { AgentTarget, Card } from "../../shared/types.js";
import {
  AntigravityMessageMetaSchema,
  SendMessageResponseSchema,
  type AntigravityHostClient,
  type ConvertIdeaInput,
  type CreateCardInput,
  type UpdateCardInput,
} from "./kanbanHookTypes.js";
import type { McpHostContext } from "./useMcpHost.js";

export function useCardActions(host: McpHostContext) {
  const {
    app,
    view,
    capabilities,
    setErrorMessage,
    pushToast,
    executeToolCall,
    runBoardMutation,
    mutateAndRefresh,
  } = host;

  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  const createCard = useCallback(
    async (input: CreateCardInput) => {
      if (!view) return null;
      const res = await runBoardMutation("kanban_create_card", {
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
    [runBoardMutation, view, pushToast],
  );

  const updateCard = useCallback(
    async (input: UpdateCardInput) => {
      if (!view) return null;
      return runBoardMutation("kanban_update_card", {
        boardId: view.activeBoardId,
        ...input,
      });
    },
    [runBoardMutation, view],
  );

  const archiveCard = useCallback(
    (cardId: string) =>
      mutateAndRefresh(
        "card_archive",
        { cardId, actor: "user" },
        { title: "Card archived", detail: cardId, tone: "slate" },
      ),
    [mutateAndRefresh],
  );

  const convertIdeaToTask = useCallback(
    (input: ConvertIdeaInput) =>
      mutateAndRefresh(
        "card_convert",
        {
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
        },
        {
          title: "Idea converted",
          detail: `${input.ideaId} → task`,
          tone: "emerald",
        },
      ),
    [mutateAndRefresh],
  );

  const linkCards = useCallback(
    (sourceCardId: string, targetCardId: string) =>
      mutateAndRefresh(
        "card_link",
        { sourceCardId, targetCardId },
        {
          title: "Cards linked",
          detail: `${sourceCardId} ↔ ${targetCardId}`,
          tone: "teal",
        },
      ),
    [mutateAndRefresh],
  );

  const moveCard = useCallback(
    async (cardId: string, targetColumnId: string, targetOrder?: number) => {
      if (!view) return null;
      const targetCol = view.board.columns.find((c) => c.id === targetColumnId);
      const res = await runBoardMutation("kanban_move_card", {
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
    [runBoardMutation, view, pushToast],
  );

  const deleteCard = useCallback(
    async (cardId: string) => {
      if (!view) return null;
      const res = await runBoardMutation("kanban_delete_card", {
        boardId: view.activeBoardId,
        cardId,
      });
      if (res) {
        pushToast("Card removed", `${cardId} deleted from board.`, "slate");
      }
      return res;
    },
    [runBoardMutation, view, pushToast],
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

      const targetBoardId = view.activeBoardId;
      setBusyCardId(card.id);
      try {
        if (column.action.kind === "shell_command") {
          const updated = await runBoardMutation("kanban_run_shell_action", {
            boardId: targetBoardId,
            cardId: card.id,
          });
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
          const queuedRes = await executeToolCall("agent_start_run", {
            boardId: targetBoardId,
            taskId: card.id,
            status: "queued",
            autoAdvance: false,
            summary: `${column.title}: ${column.action.label}`,
          });
          const structured = queuedRes?.structuredContent as
            | { run?: { id?: unknown }; alreadyActive?: boolean }
            | undefined;
          const structuredRun = structured?.run;
          if (typeof structuredRun?.id !== "string") {
            pushToast(
              "Action not dispatched",
              `Could not start a tracked run for "${card.id}"; the agent was not contacted.`,
              "amber",
            );
            return;
          }
          if (structured?.alreadyActive) {
            pushToast(
              "Action not dispatched",
              `Task "${card.id}" already has active run ${structuredRun.id}; the agent was not contacted again.`,
              "amber",
            );
            return;
          }
          queuedRunId = structuredRun.id;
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

        const recordRes = await runBoardMutation("kanban_record_action_run", {
          boardId: targetBoardId,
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
    [
      view,
      app,
      capabilities,
      setErrorMessage,
      pushToast,
      executeToolCall,
      runBoardMutation,
    ],
  );

  return {
    busyCardId,
    createCard,
    updateCard,
    archiveCard,
    convertIdeaToTask,
    linkCards,
    moveCard,
    deleteCard,
    runColumnAction,
  };
}
