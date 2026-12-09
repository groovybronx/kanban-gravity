import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { KanbanViewPayload } from "../../shared/types.js";
import type { AgentService } from "../services/AgentService.js";
import type { BoardService } from "../services/BoardService.js";
import type { CardService } from "../services/CardService.js";
import type { ConversationService } from "../services/ConversationService.js";
import type { GitService } from "../services/GitService.js";
import type { KnowledgeService } from "../services/KnowledgeService.js";
import { KanbanStoreError } from "../storageUtils.js";

export interface McpToolDeps {
  boardService: BoardService;
  cardService: CardService;
  conversationService: ConversationService;
  knowledgeService: KnowledgeService;
  agentService: AgentService;
  gitService: GitService;
}

export function formatErrorResult(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : String(err);
  const text =
    err instanceof KanbanStoreError
      ? `Error [${err.code}]: ${err.message}`
      : `Error: ${message}`;
  return {
    isError: true,
    content: [{ type: "text", text }],
  };
}

export function okViewResult(
  text: string,
  view: KanbanViewPayload,
): CallToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: view,
  };
}

export function okJsonResult(
  text: string,
  structuredContent: Record<string, unknown>,
): CallToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent,
  };
}

export function withErrorHandling<TArgs extends unknown[]>(
  handler: (...args: TArgs) => Promise<CallToolResult>,
): (...args: TArgs) => Promise<CallToolResult> {
  return async (...args: TArgs) => {
    try {
      return await handler(...args);
    } catch (err) {
      return formatErrorResult(err);
    }
  };
}
