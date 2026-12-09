import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  DecisionStatusSchema,
  KnowledgeCategorySchema,
} from "../../shared/types.js";
import {
  formatKnowledgeSearchText,
  formatProjectContextText,
} from "../formatters.js";
import {
  okJsonResult,
  withErrorHandling,
  type McpToolDeps,
} from "./registerTool.js";

export function registerKnowledgeTools(
  server: McpServer,
  deps: Pick<McpToolDeps, "knowledgeService">,
): void {
  const { knowledgeService } = deps;

  registerAppTool(
    server,
    "project_get_context",
    {
      title: "Get project context",
      description:
        "Call at session start or before working on a task to load approved decisions, pinned notes, active task details, linked cards, recent messages, pending instructions, and active runs.",
      inputSchema: {
        boardId: z.string().optional(),
        taskId: z.string().optional(),
        tokenBudget: z.number().int().positive().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async ({ boardId, taskId, tokenBudget }) => {
      const bundle = await knowledgeService.buildContext(
        boardId,
        taskId,
        tokenBudget ? { tokenBudget } : undefined,
      );
      return okJsonResult(formatProjectContextText(bundle), { ...bundle });
    }),
  );

  registerAppTool(
    server,
    "knowledge_search",
    {
      title: "Search project knowledge",
      description:
        "Search project decisions and active notes by query and optional decision status.",
      inputSchema: {
        boardId: z.string().optional(),
        query: z.string().optional(),
        status: DecisionStatusSchema.optional(),
        category: KnowledgeCategorySchema.optional(),
        tags: z.array(z.string()).optional(),
        includeMessages: z.boolean().optional(),
        limit: z.number().int().positive().max(100).optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(
      async ({
        boardId,
        query,
        status,
        category,
        tags,
        includeMessages,
        limit,
      }) => {
        const result = await knowledgeService.searchKnowledge(
          boardId,
          query,
          status,
          {
            ...(category ? { category } : {}),
            ...(tags ? { tags } : {}),
            ...(includeMessages !== undefined ? { includeMessages } : {}),
            ...(limit !== undefined ? { limit } : {}),
          },
        );
        return okJsonResult(formatKnowledgeSearchText(result), { ...result });
      },
    ),
  );

  registerAppTool(
    server,
    "knowledge_propose_decision",
    {
      title: "Propose decision",
      description:
        "Record an architectural or design decision discovered during work. Always starts as 'proposed' and requires human approval.",
      inputSchema: {
        boardId: z.string().optional(),
        title: z.string().trim().min(1).max(200),
        description: z.string().max(5000).optional(),
        rationale: z.string().max(5000).optional(),
        category: KnowledgeCategorySchema.optional(),
        proposedBy: z.string().min(1).default("agent"),
        tags: z.array(z.string()).optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async (args) => {
      const decision = await knowledgeService.proposeDecision(args);
      return okJsonResult(
        `Proposed decision ${decision.id}: ${decision.title} (status: ${decision.status}).`,
        { decision },
      );
    }),
  );

  registerAppTool(
    server,
    "knowledge_approve_decision",
    {
      title: "Approve decision",
      description: "Approve a proposed project decision (UI/human-only).",
      inputSchema: {
        boardId: z.string().optional(),
        decisionId: z.string().min(1),
        approvedBy: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    withErrorHandling(async ({ boardId, decisionId, approvedBy }) => {
      const decision = await knowledgeService.approveDecision(
        boardId,
        decisionId,
        approvedBy,
      );
      return okJsonResult(
        `Approved decision ${decision.id}: ${decision.title}.`,
        { decision },
      );
    }),
  );

  registerAppTool(
    server,
    "knowledge_reject_decision",
    {
      title: "Reject decision",
      description: "Reject a proposed project decision (UI/human-only).",
      inputSchema: {
        boardId: z.string().optional(),
        decisionId: z.string().min(1),
        rejectedBy: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    withErrorHandling(async ({ boardId, decisionId, rejectedBy }) => {
      const decision = await knowledgeService.rejectDecision(
        boardId,
        decisionId,
        rejectedBy,
      );
      return okJsonResult(
        `Rejected decision ${decision.id}: ${decision.title}.`,
        { decision },
      );
    }),
  );

  registerAppTool(
    server,
    "knowledge_supersede_decision",
    {
      title: "Supersede decision",
      description:
        "Mark an existing decision as superseded by another decision (UI/human-only).",
      inputSchema: {
        boardId: z.string().optional(),
        decisionId: z.string().min(1),
        supersededById: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    withErrorHandling(async ({ boardId, decisionId, supersededById }) => {
      const decision = await knowledgeService.supersedeDecision(
        boardId,
        decisionId,
        supersededById,
      );
      return okJsonResult(
        `Superseded decision ${decision.id} with ${supersededById}.`,
        { decision },
      );
    }),
  );
}
