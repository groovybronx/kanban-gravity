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
  "1. Session start: call `project_get_context` (with `taskId` if known) and `instruction_get_pending` to load approved decisions, pinned notes, active runs, and queued user instructions.",
  "2. Task pickup: before editing code for a task, call `agent_start_run` (passing `runId` if provided in the prompt; this auto-advances `backlog`/`plan` tasks to `develop`). Use `git_link_card` when working on a branch.",
  "3. Progress & decisions: call `agent_update_run` as files change, `kanban_update_card` to tick checklist items (preserve existing items), and `knowledge_propose_decision` for architectural/design choices (always starts `proposed`; never auto-approve).",
  "4. Completion & HITL: call `agent_complete_run` when implementation & checks finish (auto-advances `develop` -> `test`), and `instruction_acknowledge` for handled instructions. Never move a task to `complete`/`done` without explicit user confirmation.",
  "5. Hygiene: search with `card_search` before creating cards, use `card_archive` instead of deleting, and use `agent_report_blocker` if blocked.",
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
