import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  BoardPresetSchema,
  CardPrioritySchema,
  CardTypeSchema,
  ChecklistItemSchema,
  ColumnSchema,
  DecisionStatusSchema,
  IdeaStatusSchema,
  KnowledgeCategorySchema,
  MessageAuthorTypeSchema,
  NoteStatusSchema,
  PrimitiveMetadataSchema,
  TaskStatusSchema,
  type Board,
  type KanbanViewPayload,
} from "../shared/types.js";
import { executeShellAction } from "./actionRunner.js";
import {
  formatCardDetailsText,
  formatCardSearchText,
  formatConversationText,
  formatGitStatusText,
  formatKnowledgeSearchText,
  formatPendingInstructionsText,
  formatProjectContextText,
} from "./formatters.js";
import { ActivityService } from "./services/ActivityService.js";
import { AgentService } from "./services/AgentService.js";
import { CardService } from "./services/CardService.js";
import { ConversationService } from "./services/ConversationService.js";
import { GitService } from "./services/GitService.js";
import { KnowledgeService } from "./services/KnowledgeService.js";
import { KanbanStoreError, type KanbanStore } from "./store.js";

export const APP_RESOURCE_URI = "ui://kanban-gravity/app.html";

export interface KanbanServerOptions {
  store: KanbanStore;
  resolveAppHtml: () => Promise<string>;
}

function formatBoardSummaryText(view: KanbanViewPayload): string {
  const { board } = view;
  const activeTasks = board.cards.filter(
    (card) => card.type === "task" && card.archivedAt === null,
  );
  const counts = board.columns.map((col) => {
    const count = activeTasks.filter((card) => card.columnId === col.id).length;
    return `${col.title}: ${count}`;
  });

  const activeRunsCount = board.agentRuns.filter(
    (r) =>
      r.status === "queued" ||
      r.status === "running" ||
      r.status === "awaiting_review" ||
      r.status === "blocked",
  ).length;
  const pendingInstructionsCount = board.pendingInstructions.filter(
    (ins) => ins.status === "queued" || ins.status === "delivered",
  ).length;

  const lines = [
    `Board: ${board.name} (${board.id})`,
    board.workspacePath
      ? `Workspace: ${board.workspacePath}`
      : "Workspace: (not linked)",
    `Pipeline: ${counts.join(" | ")}`,
    `Total tasks: ${activeTasks.length} (Total cards: ${board.cards.length}) | Active runs: ${activeRunsCount} | Pending instructions: ${pendingInstructionsCount}`,
  ];

  if (activeTasks.length > 0) {
    lines.push("", "Tasks:");
    for (const col of board.columns) {
      const colCards = activeTasks
        .filter((card) => card.columnId === col.id)
        .sort((a, b) => a.order - b.order);
      for (const card of colCards) {
        lines.push(
          `- [${col.title}] ${card.id}: ${card.title} (${card.priority})`,
        );
      }
    }
  }
  return lines.join("\n");
}

function formatErrorResult(err: unknown): CallToolResult {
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

function okViewResult(text: string, view: KanbanViewPayload): CallToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: view,
  };
}

function okJsonResult(
  text: string,
  structuredContent: Record<string, unknown>,
): CallToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent,
  };
}

function findColumnTitle(board: Board, columnId: string): string {
  return board.columns.find((c) => c.id === columnId)?.title ?? columnId;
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
  const gitService = new GitService(store, activityService);
  const cardService = new CardService(store, activityService);
  const conversationService = new ConversationService(store, activityService);
  const knowledgeService = new KnowledgeService(store, activityService);
  const agentService = new AgentService(store, activityService, gitService);

  // 1. Register the self-contained MCP App HTML resource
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

  // 2. Primary UI entrypoint tool (aux_pane + global) — accepts empty {} input
  registerAppTool(
    server,
    "open_kanban",
    {
      title: "Kanban Gravity",
      description:
        "Open or refresh the interactive Kanban board in the side pane (aux_pane) or full-page view.",
      inputSchema: {
        boardId: z
          .string()
          .optional()
          .describe(
            "Optional board ID to focus. Uses the active board when omitted.",
          ),
      },
      _meta: {
        ui: {
          resourceUri: APP_RESOURCE_URI,
          visibility: ["model", "app"],
        },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Kanban" },
            { type: "global", title: "Kanban Gravity" },
          ],
        },
      },
    },
    async ({ boardId }) => {
      try {
        const view = await store.getViewPayload(boardId);
        return okViewResult(formatBoardSummaryText(view), view);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 3. Collaborative tools (model + app)
  registerAppTool(
    server,
    "kanban_list_boards",
    {
      title: "List Kanban boards",
      description:
        "List all available Kanban boards with their card and column counts.",
      inputSchema: {},
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async () => {
      try {
        const result = await store.listBoards();
        const text = result.boards
          .map(
            (b) =>
              `- ${b.name} (${b.id})${b.id === result.activeBoardId ? " [active]" : ""}: ${b.cardCount} cards across ${b.columnCount} columns`,
          )
          .join("\n");
        return {
          content: [{ type: "text", text }],
          structuredContent: result,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_get_board",
    {
      title: "Get Kanban board",
      description:
        "Read the full state of a Kanban board (columns, cards, actions, history).",
      inputSchema: {
        boardId: z
          .string()
          .optional()
          .describe("Board ID (defaults to active board)."),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async ({ boardId }) => {
      try {
        const view = await store.getViewPayload(boardId);
        return okViewResult(formatBoardSummaryText(view), view);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_create_card",
    {
      title: "Create Kanban card",
      description:
        "Create a new idea, note, or task card. Use type='idea' for exploratory concepts, type='note' for durable references, and type='task' for executable Board work.",
      inputSchema: {
        boardId: z.string().optional(),
        columnId: z
          .string()
          .optional()
          .describe(
            "Stage column ID for tasks (defaults to first column, e.g. Backlog).",
          ),
        type: CardTypeSchema.optional().describe(
          "Card type: 'task' (default, shown on Board), 'idea' (Ideas & Notes), or 'note' (durable reference).",
        ),
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe(
            "Concise, action-oriented title (e.g. 'Add lockfile to KanbanStore').",
          ),
        description: z
          .string()
          .max(10000)
          .optional()
          .describe("Problem context, scope, and expected behavior."),
        priority: CardPrioritySchema.optional().describe(
          "Priority: 'low' | 'medium' (default) | 'high' | 'critical'.",
        ),
        tags: z
          .array(z.string().trim().min(1).max(32))
          .max(20)
          .optional()
          .describe("Short lowercase domain tags (e.g. ['mcp', 'security'])."),
        linkedFiles: z
          .array(z.string().trim().min(1).max(400))
          .max(50)
          .optional()
          .describe("Project-relative file paths relevant to this card."),
        checklist: z
          .array(ChecklistItemSchema)
          .max(50)
          .optional()
          .describe("Actionable sub-steps as { id, text, done } items."),
        notes: z
          .string()
          .max(10000)
          .optional()
          .describe(
            "Acceptance criteria, edge cases, or implementation notes.",
          ),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const { card } = await cardService.createCard({
          ...args,
          type: args.type ?? "task",
        });
        const view = await store.getViewPayload(args.boardId);
        if (card.type === "task") {
          const stageTitle = findColumnTitle(view.board, card.columnId);
          return okViewResult(
            `Created card ${card.id} ("${card.title}") in stage "${stageTitle}".`,
            view,
          );
        }
        return okViewResult(
          `Created ${card.type} ${card.id} ("${card.title}").`,
          view,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_move_card",
    {
      title: "Move Kanban card",
      description:
        "Move a Kanban card to another pipeline stage or reorder it within its column. Never move to 'complete' without explicit human confirmation.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
        targetColumnId: z.string().min(1),
        targetOrder: z.number().int().min(0).optional(),
        actor: z.enum(["user", "agent"]).optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const { card, view } = await store.moveCard(args);
        const stageTitle = findColumnTitle(view.board, card.columnId);
        return okViewResult(
          `Moved card ${card.id} ("${card.title}") to stage "${stageTitle}".`,
          view,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_update_card",
    {
      title: "Update Kanban card",
      description:
        "Update fields on an existing card (title, description, priority, tags, checklist, linkedFiles, notes, plus typed idea/note/task fields such as ideaStatus, pinned, favorite, blocked).",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
        title: z.string().trim().min(1).max(200).optional(),
        description: z.string().max(10000).optional(),
        priority: CardPrioritySchema.optional(),
        tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
        linkedFiles: z
          .array(z.string().trim().min(1).max(400))
          .max(50)
          .optional(),
        checklist: z.array(ChecklistItemSchema).max(50).optional(),
        notes: z.string().max(10000).optional(),
        ideaStatus: IdeaStatusSchema.optional(),
        explorationNotes: z.string().max(10000).optional(),
        noteStatus: NoteStatusSchema.optional(),
        pinned: z.boolean().optional(),
        favorite: z.boolean().optional(),
        taskStatus: TaskStatusSchema.optional(),
        blocked: z.boolean().optional(),
        blockerReason: z.string().max(1000).nullable().optional(),
        restore: z.boolean().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const card = await cardService.updateCard(args);
        const view = await store.getViewPayload(args.boardId);
        return okViewResult(`Updated card ${card.id} ("${card.title}").`, view);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_delete_card",
    {
      title: "Delete Kanban card",
      description: "Delete a card from a Kanban board.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async ({ boardId, cardId }) => {
      try {
        const view = await store.deleteCard(boardId, cardId);
        return okViewResult(`Deleted card ${cardId}.`, view);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 4. App-only tools (hidden from model, callable exclusively by the UI)
  registerAppTool(
    server,
    "kanban_create_board",
    {
      title: "Create board",
      description:
        "Create a new Kanban board using the Simple (4 stages) or Advanced (7 stages, default) preset.",
      inputSchema: {
        name: z.string().min(1),
        description: z.string().optional(),
        workspacePath: z.string().nullable().optional(),
        keyPrefix: z.string().optional(),
        preset: BoardPresetSchema.optional(),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) => {
      try {
        const view = await store.createBoard(args);
        return okViewResult(
          `Created board "${view.board.name}" (${view.board.id}).`,
          view,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_update_board",
    {
      title: "Update board",
      description:
        "Update board name, description, workspacePath, or keyPrefix.",
      inputSchema: {
        boardId: z.string().min(1),
        name: z.string().min(1).optional(),
        description: z.string().optional(),
        workspacePath: z.string().nullable().optional(),
        keyPrefix: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) => {
      try {
        const view = await store.updateBoard(args);
        return okViewResult(`Updated board "${view.board.name}".`, view);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_delete_board",
    {
      title: "Delete board",
      description:
        "Delete a Kanban board when at least one other board exists.",
      inputSchema: {
        boardId: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async ({ boardId }) => {
      try {
        const view = await store.deleteBoard(boardId);
        return okViewResult(
          `Deleted board ${boardId}. Active board: ${view.board.name}.`,
          view,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_save_columns",
    {
      title: "Save board columns",
      description:
        "Replace or reorder pipeline columns and their configured actions.",
      inputSchema: {
        boardId: z.string().optional(),
        columns: z.array(ColumnSchema).min(1),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async ({ boardId, columns }) => {
      try {
        const view = await store.saveColumns(boardId, columns);
        return okViewResult(
          `Saved ${view.board.columns.length} columns for "${view.board.name}".`,
          view,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_record_action_run",
    {
      title: "Record action run",
      description:
        "Persist an agent or UI action execution entry in the board history.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
        columnId: z.string().min(1),
        columnTitle: z.string().min(1),
        actionKind: z.enum(["agent_prompt", "shell_command"]),
        actionLabel: z.string().min(1),
        status: z.enum(["dispatched", "success", "failed"]),
        summary: z.string().min(1),
        output: z.string().optional(),
        exitCode: z.number().int().nullable().optional(),
        conversationId: z.string().nullable().optional(),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) => {
      try {
        const { run, view } = await store.recordActionRun(args);
        return okViewResult(
          `Recorded action run ${run.id} for ${run.cardId}.`,
          view,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "kanban_run_shell_action",
    {
      title: "Run shell column action",
      description:
        "Execute the shell command configured on a card's current column inside the board's workspacePath.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async ({ boardId, cardId }) => {
      try {
        const board = await store.getBoard(boardId);
        const card = board.cards.find((c) => c.id === cardId);
        if (!card) {
          throw new Error(
            `Card "${cardId}" not found in board "${board.name}".`,
          );
        }

        const column = board.columns.find((col) => col.id === card.columnId);
        if (!column) {
          throw new Error(`Column "${card.columnId}" not found.`);
        }

        if (!column.action || column.action.kind !== "shell_command") {
          throw new Error(
            `Column "${column.title}" does not have a shell_command action configured.`,
          );
        }

        if (!board.workspacePath) {
          throw new Error(
            `Board "${board.name}" has no workspacePath configured. Set a project directory in board settings before running shell actions.`,
          );
        }

        const command = column.action.command.trim();

        const execResult = await executeShellAction({
          command,
          cwd: board.workspacePath,
          timeoutMs: column.action.timeoutMs,
          env: {
            KANBAN_BOARD_ID: board.id,
            KANBAN_BOARD_NAME: board.name,
            KANBAN_CARD_ID: card.id,
            KANBAN_CARD_TITLE: card.title,
            KANBAN_CARD_DESCRIPTION: card.description,
            KANBAN_CARD_NOTES: card.notes,
            KANBAN_CARD_PRIORITY: card.priority,
            KANBAN_CARD_TAGS: card.tags.join(","),
            KANBAN_CARD_FILES: card.linkedFiles.join(","),
            KANBAN_STAGE_ID: column.id,
            KANBAN_STAGE_TITLE: column.title,
            KANBAN_WORKSPACE_PATH: board.workspacePath,
          },
        });

        const succeeded = !execResult.timedOut && execResult.exitCode === 0;
        const durationSec = (execResult.durationMs / 1000).toFixed(2);
        const summary = execResult.timedOut
          ? `Timed out after ${column.action.timeoutMs} ms · ${command}`
          : `exit ${execResult.exitCode ?? "null"} · ${command} (${durationSec}s)`;

        const { run, view } = await store.recordActionRun({
          boardId: board.id,
          cardId: card.id,
          columnId: column.id,
          columnTitle: column.title,
          actionKind: "shell_command",
          actionLabel: column.action.label,
          status: succeeded ? "success" : "failed",
          summary,
          output: execResult.output || "(no output)",
          exitCode: execResult.exitCode,
        });

        return {
          content: [
            { type: "text", text: `${column.action.label}: ${summary}` },
          ],
          structuredContent: {
            ...view,
            lastRun: run,
          },
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // ===========================================================================
  // V1 Enriched MCP Gateway Tools
  // ===========================================================================

  // --- Project Tools ---

  registerAppTool(
    server,
    "project_get_overview",
    {
      title: "Get project overview",
      description:
        "Return high-level project metrics, pipeline counts, active agent runs, blocked tasks, and recent activity.",
      inputSchema: {
        boardId: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async ({ boardId }) => {
      try {
        const board = await store.getBoard(boardId);
        const activeCards = board.cards.filter((c) => !c.archivedAt);
        const ideas = activeCards.filter((c) => c.type === "idea");
        const notes = activeCards.filter((c) => c.type === "note");
        const tasks = activeCards.filter((c) => c.type === "task");
        const blockedTasks = tasks.filter((c) => c.blocked);
        const activeRuns = board.agentRuns.filter(
          (r) =>
            r.status === "queued" ||
            r.status === "running" ||
            r.status === "awaiting_review",
        );
        const pendingInstructions = board.pendingInstructions.filter(
          (ins) =>
            ins.status === "queued" ||
            ins.status === "delivered" ||
            ins.status === "failed",
        );
        const proposedDecisions = board.decisions.filter(
          (d) => d.status === "proposed",
        );
        const approvedDecisions = board.decisions.filter(
          (d) => d.status === "approved",
        );

        const pipeline = board.columns.map((col) => ({
          columnId: col.id,
          title: col.title,
          count: tasks.filter((c) => c.columnId === col.id).length,
        }));

        const overview = {
          project: {
            id: board.id,
            name: board.name,
            description: board.description,
            status: board.status,
            workspacePath: board.workspacePath,
            updatedAt: board.updatedAt,
          },
          counts: {
            totalCards: activeCards.length,
            ideas: ideas.length,
            notes: notes.length,
            tasks: tasks.length,
            archivedCards: board.cards.length - activeCards.length,
            blockedTasks: blockedTasks.length,
            activeAgentRuns: activeRuns.length,
            pendingInstructions: pendingInstructions.length,
            proposedDecisions: proposedDecisions.length,
            approvedDecisions: approvedDecisions.length,
          },
          pipeline,
          activeRuns,
          blockedCards: blockedTasks,
          recentActivity: board.activityEvents.slice(0, 10),
        };

        const summary = [
          `Project: ${board.name} (${board.id})`,
          `Cards: ${tasks.length} tasks, ${ideas.length} ideas, ${notes.length} notes (${blockedTasks.length} blocked)`,
          `Active runs: ${activeRuns.length} | Pending instructions: ${pendingInstructions.length} | Proposed decisions: ${proposedDecisions.length}`,
        ].join("\n");

        return okJsonResult(summary, overview);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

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
    async ({ boardId, taskId, tokenBudget }) => {
      try {
        const bundle = await knowledgeService.buildContext(
          boardId,
          taskId,
          tokenBudget ? { tokenBudget } : undefined,
        );
        return okJsonResult(formatProjectContextText(bundle), { ...bundle });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // --- Card Tools ---

  registerAppTool(
    server,
    "card_get",
    {
      title: "Get card details",
      description: "Fetch a single card (idea, note, or task) by ID.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async ({ boardId, cardId }) => {
      try {
        const { board, card } = await cardService.getCard(boardId, cardId);
        const columnTitle = findColumnTitle(board, card.columnId);
        return okJsonResult(formatCardDetailsText(card, columnTitle), {
          boardId: board.id,
          card,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "card_search",
    {
      title: "Search cards",
      description:
        "Search cards by type (idea, note, task), text query, tags, category, pinned, blocked, or archived status.",
      inputSchema: {
        boardId: z.string().optional(),
        type: CardTypeSchema.optional(),
        query: z.string().optional(),
        tags: z.array(z.string()).optional(),
        category: z.string().optional(),
        includeArchived: z.boolean().optional(),
        pinnedOnly: z.boolean().optional(),
        blockedOnly: z.boolean().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const cards = await cardService.searchCards(args);
        return okJsonResult(formatCardSearchText(cards), {
          count: cards.length,
          cards,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "card_archive",
    {
      title: "Archive card",
      description:
        "Archive a card instead of deleting it so project history and ideas are preserved.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
        actor: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async ({ boardId, cardId, actor }) => {
      try {
        const card = await cardService.archiveCard(boardId, cardId, actor);
        return okJsonResult(`Archived card ${card.id}: ${card.title}`, {
          card,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "card_link",
    {
      title: "Link cards",
      description: "Create a bidirectional link between two cards on a board.",
      inputSchema: {
        boardId: z.string().optional(),
        sourceCardId: z.string().min(1),
        targetCardId: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async ({ boardId, sourceCardId, targetCardId }) => {
      try {
        const { source, target } = await cardService.linkCards(
          boardId,
          sourceCardId,
          targetCardId,
        );
        return okJsonResult(`Linked ${source.id} <-> ${target.id}.`, {
          source,
          target,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "card_convert",
    {
      title: "Convert idea to tasks",
      description:
        "Convert an idea card into one or more task cards while preserving the original idea and linking them.",
      inputSchema: {
        boardId: z.string().optional(),
        ideaId: z.string().min(1),
        tasks: z
          .array(
            z.object({
              title: z.string().min(1),
              description: z.string().optional(),
              columnId: z.string().optional(),
              priority: CardPrioritySchema.optional(),
              tags: z.array(z.string()).optional(),
              acceptanceCriteria: z.string().optional(),
            }),
          )
          .min(1),
        actor: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const result = await cardService.convertIdeaToTasks(args);
        const taskIds = result.tasks.map((t) => t.id).join(", ");
        return okJsonResult(
          `Converted idea ${result.idea.id} into ${result.tasks.length} task(s): ${taskIds}.`,
          { ...result },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // --- Conversation & Instruction Tools ---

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
    async (args) => {
      try {
        const message = await conversationService.addMessage(args);
        return okJsonResult(
          `Added ${message.authorType} message ${message.id} to conversation ${message.conversationId}.`,
          { message },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async ({ boardId, cardId, conversationId }) => {
      try {
        const messages = await conversationService.getConversation(boardId, {
          cardId,
          conversationId,
        });
        return okJsonResult(formatConversationText(messages), {
          count: messages.length,
          messages,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async (args) => {
      try {
        const instruction = await conversationService.queueInstruction(args);
        return okJsonResult(
          `Queued instruction ${instruction.id} (status: ${instruction.status}).`,
          { instruction },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async ({ boardId, includeDelivered }) => {
      try {
        const instructions = await conversationService.getPendingInstructions(
          boardId,
          includeDelivered,
        );
        return okJsonResult(formatPendingInstructionsText(instructions), {
          count: instructions.length,
          instructions,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async ({ boardId, instructionId, actor }) => {
      try {
        const instruction = await conversationService.acknowledgeInstruction(
          boardId,
          instructionId,
          actor,
        );
        return okJsonResult(`Acknowledged instruction ${instruction.id}.`, {
          instruction,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "instruction_mark_delivered",
    {
      title: "Mark instruction delivered",
      description:
        "Mark a queued or failed pending instruction as delivered to the agent bridge (UI-only).",
      inputSchema: {
        boardId: z.string().optional(),
        instructionId: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async ({ boardId, instructionId }) => {
      try {
        const instruction = await conversationService.markDelivered(
          boardId,
          instructionId,
        );
        return okJsonResult(
          `Marked instruction ${instruction.id} as delivered.`,
          { instruction },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async ({ boardId, instructionId, error }) => {
      try {
        const instruction = await conversationService.failInstruction(
          boardId,
          instructionId,
          error,
        );
        return okJsonResult(`Marked instruction ${instruction.id} as failed.`, {
          instruction,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // --- Knowledge Tools ---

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
    async ({
      boardId,
      query,
      status,
      category,
      tags,
      includeMessages,
      limit,
    }) => {
      try {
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
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async (args) => {
      try {
        const decision = await knowledgeService.proposeDecision(args);
        return okJsonResult(
          `Proposed decision ${decision.id}: ${decision.title} (status: ${decision.status}).`,
          { decision },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async ({ boardId, decisionId, approvedBy }) => {
      try {
        const decision = await knowledgeService.approveDecision(
          boardId,
          decisionId,
          approvedBy,
        );
        return okJsonResult(
          `Approved decision ${decision.id}: ${decision.title}.`,
          { decision },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async ({ boardId, decisionId, rejectedBy }) => {
      try {
        const decision = await knowledgeService.rejectDecision(
          boardId,
          decisionId,
          rejectedBy,
        );
        return okJsonResult(
          `Rejected decision ${decision.id}: ${decision.title}.`,
          { decision },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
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
    async ({ boardId, decisionId, supersededById }) => {
      try {
        const decision = await knowledgeService.supersedeDecision(
          boardId,
          decisionId,
          supersededById,
        );
        return okJsonResult(
          `Superseded decision ${decision.id} with ${supersededById}.`,
          { decision },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // --- Agent Execution Tools ---

  registerAppTool(
    server,
    "agent_start_run",
    {
      title: "Start agent run",
      description:
        "Call when starting implementation on a task (pass runId if provided in the prompt) to track execution and auto-advance backlog/plan tasks to develop.",
      inputSchema: {
        boardId: z.string().optional(),
        taskId: z.string().min(1),
        runId: z.string().min(1).optional(),
        status: z.enum(["queued", "running"]).optional(),
        agentSessionId: z.string().nullable().optional(),
        conversationId: z.string().nullable().optional(),
        summary: z.string().optional(),
        autoAdvance: z.boolean().optional(),
        gitBranch: z.string().max(200).nullable().optional(),
        gitCommitSha: z.string().max(64).nullable().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const { run, stageTransition } =
          await agentService.startRunWithTransition(args);
        const notes: string[] = [];
        if (stageTransition.moved) {
          notes.push(
            `Moved ${run.taskId} to "${stageTransition.toColumnTitle ?? stageTransition.toColumnId}" (${stageTransition.taskStatus}).`,
          );
        } else if (stageTransition.skippedReason === "missing_column") {
          notes.push(
            `Stage auto-advance skipped: target column "develop" not found on board.`,
          );
        }
        if (stageTransition.wipWarning) {
          notes.push(`Warning: ${stageTransition.wipWarning}`);
        }
        const suffix = notes.length > 0 ? ` ${notes.join(" ")}` : "";
        return okJsonResult(
          `Started agent run ${run.id} for task ${run.taskId}.${suffix}`,
          { run, stageTransition },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "agent_update_run",
    {
      title: "Update agent run",
      description:
        "Call during execution to record progress summaries, touchedFiles, branch/commit refs, or blocked status on an active run.",
      inputSchema: {
        boardId: z.string().optional(),
        runId: z.string().min(1),
        status: z.enum(["queued", "running", "blocked"]).optional(),
        summary: z.string().optional(),
        touchedFiles: z.array(z.string()).optional(),
        error: z.string().nullable().optional(),
        blockerReason: z.string().max(2000).nullable().optional(),
        gitBranch: z.string().max(200).nullable().optional(),
        gitCommitSha: z.string().max(64).nullable().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const run = await agentService.updateRun(args);
        return okJsonResult(
          `Updated agent run ${run.id} (status: ${run.status}).`,
          { run },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "agent_complete_run",
    {
      title: "Complete agent run",
      description:
        "Call when task work finishes (defaults to awaiting_review, auto-advancing develop -> test) or fails, with summary, result, and touchedFiles.",
      inputSchema: {
        boardId: z.string().optional(),
        runId: z.string().min(1),
        status: z.enum(["awaiting_review", "failed"]).optional(),
        summary: z.string().trim().min(1).max(2000),
        result: z.string().max(10000).nullable().optional(),
        error: z.string().max(2000).nullable().optional(),
        touchedFiles: z.array(z.string()).optional(),
        autoAdvance: z.boolean().optional(),
        gitBranch: z.string().max(200).nullable().optional(),
        gitCommitSha: z.string().max(64).nullable().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const { run, stageTransition } =
          await agentService.completeRunWithTransition(args);
        const notes: string[] = [];
        if (stageTransition.moved) {
          notes.push(
            `Moved ${run.taskId} to "${stageTransition.toColumnTitle ?? stageTransition.toColumnId}" (${stageTransition.taskStatus}).`,
          );
        } else if (stageTransition.skippedReason === "missing_column") {
          notes.push(
            `Stage auto-advance skipped: target column "test" not found on board.`,
          );
        }
        if (stageTransition.wipWarning) {
          notes.push(`Warning: ${stageTransition.wipWarning}`);
        }
        const suffix = notes.length > 0 ? ` ${notes.join(" ")}` : "";
        return okJsonResult(
          `Completed agent run ${run.id} (status: ${run.status}).${suffix}`,
          { run, stageTransition },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "agent_report_blocker",
    {
      title: "Report task blocker",
      description:
        "Mark a task as blocked with a reason and optionally mark the active agent run as blocked.",
      inputSchema: {
        boardId: z.string().optional(),
        runId: z.string().optional(),
        taskId: z.string().min(1),
        blockerReason: z.string().trim().min(1).max(1000),
        summary: z.string().max(2000).optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const result = await agentService.reportBlocker(args);
        return okJsonResult(
          `Reported blocker on task ${result.card.id}: ${args.blockerReason}`,
          { ...result },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "agent_approve_run",
    {
      title: "Approve agent run",
      description:
        "Approve an agent run that is awaiting human review (UI/human-only).",
      inputSchema: {
        boardId: z.string().optional(),
        runId: z.string().min(1),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async ({ boardId, runId }) => {
      try {
        const run = await agentService.approveRun(boardId, runId);
        return okJsonResult(`Approved agent run ${run.id}.`, { run });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // --- Read-Only Git Context & Linking Tools ---

  registerAppTool(
    server,
    "git_get_status",
    {
      title: "Get workspace Git status",
      description:
        "Inspect read-only Git branch, dirty state, modified files, and recent commits for the board's workspacePath before branching or linking.",
      inputSchema: {
        boardId: z.string().optional(),
        commitLimit: z.number().int().min(1).max(30).optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async ({ boardId, commitLimit }) => {
      try {
        const status = await gitService.getWorkspaceStatus(boardId, {
          commitLimit,
        });
        return okJsonResult(formatGitStatusText(status), { ...status });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "git_link_card",
    {
      title: "Link Git context to task",
      description:
        "Link a Git branch, verified commit SHAs, and/or modified working-tree files to a Task card (and optionally an AgentRun) during execution.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
        branch: z.string().max(200).nullable().optional(),
        linkCurrentBranch: z.boolean().optional(),
        expectedBranch: z.string().max(200).nullable().optional(),
        expectedWorkspacePath: z.string().max(1000).nullable().optional(),
        commitShas: z.array(z.string().min(4).max(64)).max(20).optional(),
        removeCommitShas: z.array(z.string().min(4).max(64)).max(50).optional(),
        linkModifiedFiles: z.boolean().optional(),
        files: z.array(z.string().min(1).max(500)).max(30).optional(),
        runId: z.string().optional(),
        actor: z.string().max(100).optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const result = await gitService.linkGitToCard(args);
        if (!result.changed && result.warnings.length === 0) {
          return okJsonResult(
            `No Git context changes applied to ${result.card.id}.`,
            { ...result },
          );
        }
        const parts = [
          result.changed
            ? `Updated Git context on ${result.card.id}`
            : `No Git context changes applied to ${result.card.id}`,
        ];
        if (result.linkedBranch) {
          parts.push(`branch: ${result.linkedBranch}`);
        } else if (args.branch === null) {
          parts.push("branch unlinked");
        }
        if (result.addedCommits.length > 0) {
          parts.push(
            `+${result.addedCommits.length} commit(s): ${result.addedCommits.map((c) => c.shortSha).join(", ")}`,
          );
        }
        if (result.removedCommits.length > 0) {
          parts.push(
            `-${result.removedCommits.length} commit(s): ${result.removedCommits.map((c) => c.shortSha).join(", ")}`,
          );
        }
        if (result.addedFiles.length > 0) {
          parts.push(`+${result.addedFiles.length} file(s)`);
        }
        if (result.warnings.length > 0) {
          parts.push(`warnings: ${result.warnings.join(" | ")}`);
        }
        return okJsonResult(parts.join(" · "), { ...result });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  return server;
}
