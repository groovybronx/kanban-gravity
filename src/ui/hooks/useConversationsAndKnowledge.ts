import { useCallback } from "react";
import { z } from "zod";
import {
  PendingInstructionSchema,
  type Board,
  type PendingInstruction,
} from "../../shared/types.js";
import type {
  ProposeDecisionInput,
  QueueInstructionInput,
  RequestRunChangesInput,
  SendConversationMessageInput,
} from "./kanbanHookTypes.js";
import type { McpHostContext } from "./useMcpHost.js";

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
    `Project: ${board.name} (boardId: ${board.id})`,
  ];

  if (card) {
    lines.push(`Card: ${card.id} — ${card.title} (${card.type})`);
  }
  if (instruction.conversationId) {
    lines.push(`Conversation: ${instruction.conversationId}`);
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
    `When you begin or complete this instruction, acknowledge it via instruction_acknowledge(boardId="${board.id}", instructionId="${instruction.id}").`,
  );

  return lines.join("\n");
}

export function useConversationsAndKnowledge(host: McpHostContext) {
  const {
    app,
    view,
    capabilities,
    setErrorMessage,
    pushToast,
    executeToolCall,
    runBoardMutation,
  } = host;

  const attemptInstructionDelivery = useCallback(
    async (
      instruction: PendingInstruction,
    ): Promise<"delivered" | "queued" | "failed"> => {
      if (!app || !view) return "queued";
      if (!capabilities.canMessage) {
        return "queued";
      }
      const targetBoardId = view.activeBoardId;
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
          await executeToolCall("instruction_fail", {
            boardId: targetBoardId,
            instructionId: instruction.id,
            error: "Host rejected message delivery.",
          });
          return "failed";
        }
        const markRes = await executeToolCall("instruction_mark_delivered", {
          boardId: targetBoardId,
          instructionId: instruction.id,
        });
        return markRes ? "delivered" : "failed";
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await executeToolCall("instruction_fail", {
          boardId: targetBoardId,
          instructionId: instruction.id,
          error: message,
        });
        return "failed";
      }
    },
    [app, view, capabilities, setErrorMessage, executeToolCall],
  );

  const sendConversationMessage = useCallback(
    async (input: SendConversationMessageInput) => {
      if (!view) return null;
      const trimmed = input.content.trim();
      if (!trimmed) return null;
      const targetBoardId = view.activeBoardId;
      const conversationId =
        input.conversationId ??
        (input.cardId ? `card:${input.cardId}` : "project:general");

      const msgResult = await executeToolCall(
        "conversation_add_message",
        {
          boardId: targetBoardId,
          cardId: input.cardId ?? null,
          conversationId,
          authorType: "user",
          content: trimmed,
        },
        { errorToastTitle: "Message error" },
      );
      if (!msgResult) {
        return null;
      }

      const shouldDispatch = input.dispatchToAgent !== false;
      if (shouldDispatch) {
        const insResult = await executeToolCall(
          "instruction_queue",
          {
            boardId: targetBoardId,
            taskId: input.cardId ?? null,
            conversationId,
            content: trimmed,
            actor: "user",
          },
          { errorToastTitle: "Queue error" },
        );
        if (insResult) {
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

      return runBoardMutation(
        "kanban_get_board",
        { boardId: targetBoardId },
        { expectedBoardId: targetBoardId },
      );
    },
    [
      view,
      executeToolCall,
      attemptInstructionDelivery,
      pushToast,
      runBoardMutation,
    ],
  );

  const queueInstruction = useCallback(
    async (input: QueueInstructionInput) => {
      if (!view) return null;
      const trimmed = input.content.trim();
      if (!trimmed) return null;
      const targetBoardId = view.activeBoardId;

      const insResult = await executeToolCall(
        "instruction_queue",
        {
          boardId: targetBoardId,
          taskId: input.taskId ?? null,
          conversationId: input.conversationId ?? null,
          content: trimmed,
          actor: "user",
        },
        { errorToastTitle: "Queue error" },
      );
      if (!insResult) {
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

      return runBoardMutation(
        "kanban_get_board",
        { boardId: targetBoardId },
        { expectedBoardId: targetBoardId },
      );
    },
    [
      view,
      executeToolCall,
      attemptInstructionDelivery,
      pushToast,
      runBoardMutation,
    ],
  );

  const retryInstruction = useCallback(
    async (instructionId: string, options?: { force?: boolean }) => {
      if (!view) return null;
      const targetBoardId = view.activeBoardId;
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
      return runBoardMutation(
        "kanban_get_board",
        { boardId: targetBoardId },
        { expectedBoardId: targetBoardId },
      );
    },
    [
      view,
      capabilities.canMessage,
      attemptInstructionDelivery,
      pushToast,
      runBoardMutation,
    ],
  );

  const acknowledgeInstruction = useCallback(
    async (instructionId: string) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "instruction_acknowledge",
        {
          boardId: view.activeBoardId,
          instructionId,
          actor: "user",
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Instruction acknowledged", instructionId, "emerald");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
  );

  const proposeDecision = useCallback(
    async (input: ProposeDecisionInput) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "knowledge_propose_decision",
        {
          boardId: view.activeBoardId,
          title: input.title,
          description: input.description ?? "",
          rationale: input.rationale ?? "",
          ...(input.category ? { category: input.category } : {}),
          proposedBy: "user",
          tags: input.tags ?? [],
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Decision proposed", input.title, "violet");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
  );

  const approveDecision = useCallback(
    async (decisionId: string) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "knowledge_approve_decision",
        {
          boardId: view.activeBoardId,
          decisionId,
          approvedBy: "user",
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Decision approved", decisionId, "emerald");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
  );

  const rejectDecision = useCallback(
    async (decisionId: string) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "knowledge_reject_decision",
        {
          boardId: view.activeBoardId,
          decisionId,
          rejectedBy: "user",
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Decision rejected", decisionId, "amber");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
  );

  const supersedeDecision = useCallback(
    async (decisionId: string, supersededById: string) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "knowledge_supersede_decision",
        {
          boardId: view.activeBoardId,
          decisionId,
          supersededById,
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast(
          "Decision superseded",
          `${decisionId} → ${supersededById}`,
          "slate",
        );
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
  );

  const approveAgentRun = useCallback(
    async (runId: string) => {
      if (!view) return null;
      const res = await runBoardMutation(
        "agent_approve_run",
        {
          boardId: view.activeBoardId,
          runId,
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Agent run approved", runId, "emerald");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
  );

  const failAgentRun = useCallback(
    async (runId: string, reason = "Cancelled by user") => {
      if (!view) return null;
      const res = await runBoardMutation(
        "agent_complete_run",
        {
          boardId: view.activeBoardId,
          runId,
          status: "failed",
          summary: reason,
          error: reason,
          autoAdvance: false,
        },
        { refreshAfter: true, expectedBoardId: view.activeBoardId },
      );
      if (res) {
        pushToast("Agent run closed", runId, "amber");
      }
      return res;
    },
    [view, runBoardMutation, pushToast],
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

  return {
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
  };
}
