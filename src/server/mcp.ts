import {
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAgentTools } from "./mcp/agentTools.js";
import { registerBoardTools } from "./mcp/boardTools.js";
import { registerCardTools } from "./mcp/cardTools.js";
import { registerConversationTools } from "./mcp/conversationTools.js";
import { registerGitTools } from "./mcp/gitTools.js";
import { registerKnowledgeTools } from "./mcp/knowledgeTools.js";
import { ActivityService } from "./services/ActivityService.js";
import { AgentService } from "./services/AgentService.js";
import { BoardService } from "./services/BoardService.js";
import { CardService } from "./services/CardService.js";
import { ConversationService } from "./services/ConversationService.js";
import { GitService } from "./services/GitService.js";
import { KnowledgeService } from "./services/KnowledgeService.js";
import type { StoreRepository } from "./repositories/StoreRepository.js";

export const APP_RESOURCE_URI = "ui://kanban-gravity/app.html";

export interface KanbanServerOptions {
  store: StoreRepository;
  resolveAppHtml: () => Promise<string>;
}

const KANBAN_MCP_INSTRUCTIONS = [
  "Kanban Gravity is the project's live companion for tasks, ideas, notes, decisions, and agent run tracking.",
  "Autonomous workflow:",
  "1. Session start: call `project_get_context` (with `taskId` and `tokenBudget` if known; includes approved decisions, pinned notes, active runs, and `pendingInstructions` scoped to `taskId`). Call `instruction_get_pending` if you also need pending instructions across other tasks, and `project_get_overview` for the board's real column IDs (`pipeline`).",
  '2. Task pickup: before editing code for a task, call `agent_start_run` (pass `runId` if provided; auto-advances forward to the board\'s `role: "active"` execution column — pass `autoAdvance: false` for discovery, planning, or verification runs). Link branch/commits with `git_link_card`.',
  "3. Progress & decisions: call `agent_update_run` at meaningful milestones, `kanban_update_card` safely (read and merge `checklist`/`linkedFiles`/`tags` to avoid overwriting), and `knowledge_propose_decision` for architectural/design choices (always starts `proposed`; never auto-approve).",
  '4. Completion & HITL: call `agent_complete_run` when work & checks finish (defaults to `awaiting_review`, auto-advancing forward to `role: "review"`), and `instruction_acknowledge` for handled instructions. Never move a task into a `role: "done"` terminal column without explicit user confirmation.',
  "5. Hygiene: search with `card_search` / `knowledge_search` before creating cards/decisions, use `card_archive` instead of deleting, and use `agent_report_blocker` if blocked.",
].join("\n");

export function createKanbanMcpServer(options: KanbanServerOptions): McpServer {
  const { store, resolveAppHtml } = options;

  const server = new McpServer(
    {
      name: "kanban-gravity",
      version: "1.0.0",
    },
    {
      instructions: KANBAN_MCP_INSTRUCTIONS,
    },
  );

  const activityService = new ActivityService(store);
  const boardService = new BoardService(store);
  const gitService = new GitService(store, activityService);
  const cardService = new CardService(store, activityService);
  const conversationService = new ConversationService(store, activityService);
  const knowledgeService = new KnowledgeService(store, activityService);
  const agentService = new AgentService(store, activityService, gitService);

  registerAppResource(
    server,
    "Kanban Gravity UI",
    APP_RESOURCE_URI,
    {
      mimeType: RESOURCE_MIME_TYPE,
      description: "Interactive side-pane and full-page Kanban workflow board.",
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await resolveAppHtml();
      return {
        contents: [
          {
            uri: APP_RESOURCE_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    },
  );

  registerBoardTools(server, { boardService }, APP_RESOURCE_URI);
  registerCardTools(server, { boardService, cardService });
  registerConversationTools(server, { conversationService });
  registerKnowledgeTools(server, { knowledgeService });
  registerAgentTools(server, { agentService });
  registerGitTools(server, { gitService });

  return server;
}
