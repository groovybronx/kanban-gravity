import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  MessageAuthorTypeSchema,
  PrimitiveMetadataSchema,
} from "../../shared/types.js";
import {
  formatConversationText,
  formatPendingInstructionsText,
} from "../formatters.js";
import {
  okJsonResult,
  withErrorHandling,
  type McpToolDeps,
} from "./registerTool.js";

export function registerConversationTools(
  server: McpServer,
  deps: Pick<McpToolDeps, "conversationService">,
): void {
  const { conversationService } = deps;

  registerAppTool(
    server,
    "conversation_add_message",
    {
      title: "Add conversation message",
      description:
        "Append a message to the project-wide or card-scoped conversation thread.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().nullable().optional(),
        conversationId: z.string().optional(),
        authorType: MessageAuthorTypeSchema.default("agent"),
        content: z.string().min(1),
        metadata: PrimitiveMetadataSchema.optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async (args) => {
      const message = await conversationService.addMessage(args);
      return okJsonResult(
        `Added ${message.authorType} message ${message.id} to conversation ${message.conversationId}.`,
        { message },
      );
    }),
  );

  registerAppTool(
    server,
    "conversation_get",
    {
      title: "Get conversation messages",
      description:
        "Retrieve messages for a project, a specific card, or a specific conversationId.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().optional(),
        conversationId: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async ({ boardId, cardId, conversationId }) => {
      const messages = await conversationService.getConversation(boardId, {
        cardId,
        conversationId,
      });
      return okJsonResult(formatConversationText(messages), {
        count: messages.length,
        messages,
      });
    }),
  );

  registerAppTool(
    server,
    "instruction_queue",
    {
      title: "Queue instruction",
      description:
        "Queue an instruction for an agent when direct messaging is unavailable or needs durable tracking.",
      inputSchema: {
        boardId: z.string().optional(),
        taskId: z.string().nullable().optional(),
        conversationId: z.string().nullable().optional(),
        content: z.string().min(1),
        actor: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async (args) => {
      const instruction = await conversationService.queueInstruction(args);
      return okJsonResult(
        `Queued instruction ${instruction.id} (status: ${instruction.status}).`,
        { instruction },
      );
    }),
  );

  registerAppTool(
    server,
    "instruction_get_pending",
    {
      title: "Get pending instructions",
      description:
        "Call at session start to fetch queued or delivered user instructions awaiting agent acknowledgement.",
      inputSchema: {
        boardId: z.string().optional(),
        includeDelivered: z.boolean().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async ({ boardId, includeDelivered }) => {
      const instructions = await conversationService.getPendingInstructions(
        boardId,
        includeDelivered,
      );
      return okJsonResult(formatPendingInstructionsText(instructions), {
        count: instructions.length,
        instructions,
      });
    }),
  );

  registerAppTool(
    server,
    "instruction_acknowledge",
    {
      title: "Acknowledge instruction",
      description:
        "Acknowledge receipt of a queued or delivered pending instruction.",
      inputSchema: {
        boardId: z.string().optional(),
        instructionId: z.string().min(1),
        actor: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async ({ boardId, instructionId, actor }) => {
      const instruction = await conversationService.acknowledgeInstruction(
        boardId,
        instructionId,
        actor,
      );
      return okJsonResult(`Acknowledged instruction ${instruction.id}.`, {
        instruction,
      });
    }),
  );

  registerAppTool(
    server,
    "instruction_mark_sending",
    {
      title: "Mark instruction sending",
      description:
        "Transition a queued, failed, or explicitly confirmed delivery_unknown instruction to sending before host dispatch (UI-only).",
      inputSchema: {
        boardId: z.string().optional(),
        instructionId: z.string().min(1),
        allowResendUnknown: z.boolean().optional(),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    withErrorHandling(
      async ({ boardId, instructionId, allowResendUnknown }) => {
        const instruction = await conversationService.markSending(
          boardId,
          instructionId,
          { allowResendUnknown },
        );
        return okJsonResult(
          `Marked instruction ${instruction.id} as sending.`,
          { instruction },
        );
      },
    ),
  );

  registerAppTool(
    server,
    "instruction_mark_delivered",
    {
      title: "Mark instruction delivered",
      description:
        "Mark a pending instruction as accepted by the host bridge (UI-only). Does not confirm agent receipt.",
      inputSchema: {
        boardId: z.string().optional(),
        instructionId: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    withErrorHandling(async ({ boardId, instructionId }) => {
      const instruction = await conversationService.markDelivered(
        boardId,
        instructionId,
      );
      return okJsonResult(
        `Marked instruction ${instruction.id} as delivered.`,
        { instruction },
      );
    }),
  );

  registerAppTool(
    server,
    "instruction_mark_delivery_unknown",
    {
      title: "Mark instruction delivery uncertain",
      description:
        "Record an uncertain delivery outcome when host transmission may have succeeded but confirmation or persistence failed (UI-only).",
      inputSchema: {
        boardId: z.string().optional(),
        instructionId: z.string().min(1),
        error: z.string().trim().min(1).max(2000),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    withErrorHandling(async ({ boardId, instructionId, error }) => {
      const instruction = await conversationService.markDeliveryUnknown(
        boardId,
        instructionId,
        error,
      );
      return okJsonResult(
        `Marked instruction ${instruction.id} as delivery_unknown.`,
        { instruction },
      );
    }),
  );

  registerAppTool(
    server,
    "instruction_fail",
    {
      title: "Mark instruction failed",
      description:
        "Record a transmission failure for a pending instruction (UI-only).",
      inputSchema: {
        boardId: z.string().optional(),
        instructionId: z.string().min(1),
        error: z.string().trim().min(1).max(2000),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    withErrorHandling(async ({ boardId, instructionId, error }) => {
      const instruction = await conversationService.failInstruction(
        boardId,
        instructionId,
        error,
      );
      return okJsonResult(`Marked instruction ${instruction.id} as failed.`, {
        instruction,
      });
    }),
  );
}
