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
    async (cardId: string) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "card_archive",
        {
          boardId: view.activeBoardId,
          cardId,
          actor: "user",
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Card archived", cardId, "slate");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
  );

  const convertIdeaToTask = useCallback(
    async (input: ConvertIdeaInput) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "card_convert",
        {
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
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Idea converted", `${input.ideaId} → task`, "emerald");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
  );

  const linkCards = useCallback(
    async (sourceCardId: string, targetCardId: string) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "card_link",
        {
          boardId: view.activeBoardId,
          sourceCardId,
          targetCardId,
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Cards linked", `${sourceCardId} ↔ ${targetCardId}`, "teal");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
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
          const structuredRun = (
            queuedRes?.structuredContent as
              { run?: { id?: unknown } } | undefined
          )?.run;
          if (typeof structuredRun?.id === "string") {
            queuedRunId = structuredRun.id;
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
