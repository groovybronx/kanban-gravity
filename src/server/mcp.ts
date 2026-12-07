import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  CardPrioritySchema,
  ChecklistItemSchema,
  ColumnSchema,
  type Board,
  type KanbanViewPayload,
} from "../shared/types.js";
import { executeShellAction } from "./actionRunner.js";
import type { KanbanStore } from "./store.js";

export const APP_RESOURCE_URI = "ui://kanban-gravity/app.html";

export interface KanbanServerOptions {
  store: KanbanStore;
  resolveAppHtml: () => Promise<string>;
}

function formatBoardSummaryText(view: KanbanViewPayload): string {
  const { board } = view;
  const counts = board.columns.map((col) => {
    const count = board.cards.filter((card) => card.columnId === col.id).length;
    return `${col.title}: ${count}`;
  });

  const lines = [
    `Board: ${board.name} (${board.id})`,
    board.workspacePath
      ? `Workspace: ${board.workspacePath}`
      : "Workspace: (not linked)",
    `Pipeline: ${counts.join(" | ")}`,
    `Total cards: ${board.cards.length}`,
  ];

  if (board.cards.length > 0) {
    lines.push("", "Cards:");
    for (const col of board.columns) {
      const colCards = board.cards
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
  return {
    isError: true,
    content: [{ type: "text", text: `Error: ${message}` }],
  };
}

function okViewResult(text: string, view: KanbanViewPayload): CallToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: view,
  };
}

function findColumnTitle(board: Board, columnId: string): string {
  return board.columns.find((c) => c.id === columnId)?.title ?? columnId;
}

export function createKanbanMcpServer(options: KanbanServerOptions): McpServer {
  const { store, resolveAppHtml } = options;

  const server = new McpServer({
    name: "kanban-gravity",
    version: "0.1.0",
  });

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
        "Create a new idea/task card on a Kanban board (defaults to the first stage).",
      inputSchema: {
        boardId: z.string().optional(),
        columnId: z
          .string()
          .optional()
          .describe("Stage column ID (defaults to Backlog)."),
        title: z.string().min(1),
        description: z.string().optional(),
        priority: CardPrioritySchema.optional(),
        tags: z.array(z.string()).optional(),
        linkedFiles: z.array(z.string()).optional(),
        checklist: z.array(ChecklistItemSchema).optional(),
        notes: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const { card, view } = await store.createCard(args);
        const stageTitle = findColumnTitle(view.board, card.columnId);
        return okViewResult(
          `Created card ${card.id} ("${card.title}") in stage "${stageTitle}".`,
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
        "Move a Kanban card to another pipeline stage or reorder it within its column.",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
        targetColumnId: z.string().min(1),
        targetOrder: z.number().int().min(0).optional(),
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
        "Update fields on an existing Kanban card (title, description, priority, tags, checklist, linkedFiles, notes).",
      inputSchema: {
        boardId: z.string().optional(),
        cardId: z.string().min(1),
        title: z.string().min(1).optional(),
        description: z.string().optional(),
        priority: CardPrioritySchema.optional(),
        tags: z.array(z.string()).optional(),
        linkedFiles: z.array(z.string()).optional(),
        checklist: z.array(ChecklistItemSchema).optional(),
        notes: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async (args) => {
      try {
        const { card, view } = await store.updateCard(args);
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
        ui: { visibility: ["model", "app"] },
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
      description: "Create a new Kanban board with default 7 pipeline stages.",
      inputSchema: {
        name: z.string().min(1),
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

  return server;
}
