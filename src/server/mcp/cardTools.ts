import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  CardLinkedFileSchema,
  CardPrioritySchema,
  CardTagSchema,
  CardTypeSchema,
  ChecklistItemSchema,
  IdeaStatusSchema,
  MAX_CARD_LINKED_FILES,
  MAX_CARD_TAGS,
  NoteStatusSchema,
  TaskStatusSchema,
  type Board,
} from "../../shared/types.js";
import { executeShellAction } from "../actionRunner.js";
import { formatCardDetailsText, formatCardSearchText } from "../formatters.js";
import {
  okJsonResult,
  okViewResult,
  withErrorHandling,
  type McpToolDeps,
} from "./registerTool.js";

function findColumnTitle(board: Board, columnId: string): string {
  return board.columns.find((c) => c.id === columnId)?.title ?? columnId;
}

export function registerCardTools(
  server: McpServer,
  deps: Pick<McpToolDeps, "boardService" | "cardService">,
): void {
  const { boardService, cardService } = deps;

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
          .array(CardTagSchema)
          .max(MAX_CARD_TAGS)
          .optional()
          .describe("Short lowercase domain tags (e.g. ['mcp', 'security'])."),
        linkedFiles: z
          .array(CardLinkedFileSchema)
          .max(MAX_CARD_LINKED_FILES)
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
    withErrorHandling(async (args) => {
      const { card, view } = await cardService.createCard({
        ...args,
        type: args.type ?? "task",
      });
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
    }),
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
    withErrorHandling(async (args) => {
      const { card, view } = await cardService.moveCard(args);
      const stageTitle = findColumnTitle(view.board, card.columnId);
      return okViewResult(
        `Moved card ${card.id} ("${card.title}") to stage "${stageTitle}".`,
        view,
      );
    }),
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
        tags: z.array(CardTagSchema).max(MAX_CARD_TAGS).optional(),
        linkedFiles: z
          .array(CardLinkedFileSchema)
          .max(MAX_CARD_LINKED_FILES)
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
    withErrorHandling(async (args) => {
      const { card, view } = await cardService.updateCardWithView(args);
      return okViewResult(`Updated card ${card.id} ("${card.title}").`, view);
    }),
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
    withErrorHandling(async ({ boardId, cardId }) => {
      const view = await cardService.deleteCard(boardId, cardId);
      return okViewResult(`Deleted card ${cardId}.`, view);
    }),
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
    withErrorHandling(async (args) => {
      const { run, view } = await cardService.recordActionRun(args);
      return okViewResult(
        `Recorded action run ${run.id} for ${run.cardId}.`,
        view,
      );
    }),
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
    withErrorHandling(async ({ boardId, cardId }) => {
      const board = await boardService.getBoard(boardId);
      const card = board.cards.find((c) => c.id === cardId);
      if (!card) {
        throw new Error(`Card "${cardId}" not found in board "${board.name}".`);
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

      const { run, view } = await cardService.recordActionRun({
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

      return okJsonResult(`${column.action.label}: ${summary}`, {
        ...view,
        lastRun: run,
      });
    }),
  );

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
    withErrorHandling(async ({ boardId, cardId }) => {
      const { board, card } = await cardService.getCard(boardId, cardId);
      const columnTitle = findColumnTitle(board, card.columnId);
      return okJsonResult(formatCardDetailsText(card, columnTitle), {
        boardId: board.id,
        card,
      });
    }),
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
    withErrorHandling(async (args) => {
      const cards = await cardService.searchCards(args);
      return okJsonResult(formatCardSearchText(cards), {
        count: cards.length,
        cards,
      });
    }),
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
    withErrorHandling(async ({ boardId, cardId, actor }) => {
      const card = await cardService.archiveCard(boardId, cardId, actor);
      return okJsonResult(`Archived card ${card.id}: ${card.title}`, {
        card,
      });
    }),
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
    withErrorHandling(async ({ boardId, sourceCardId, targetCardId }) => {
      const { source, target } = await cardService.linkCards(
        boardId,
        sourceCardId,
        targetCardId,
      );
      return okJsonResult(`Linked ${source.id} <-> ${target.id}.`, {
        source,
        target,
      });
    }),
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
    withErrorHandling(async (args) => {
      const result = await cardService.convertIdeaToTasks(args);
      const taskIds = result.tasks.map((t) => t.id).join(", ");
      return okJsonResult(
        `Converted idea ${result.idea.id} into ${result.tasks.length} task(s): ${taskIds}.`,
        { ...result },
      );
    }),
  );
}
