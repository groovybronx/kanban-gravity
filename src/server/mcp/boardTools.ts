import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  BoardPresetSchema,
  ColumnSchema,
  type PickWorkspaceResult,
} from "../../shared/types.js";
import { formatBoardSummaryText } from "../formatters.js";
import {
  okJsonResult,
  okViewResult,
  withErrorHandling,
  type McpToolDeps,
} from "./registerTool.js";

export function registerBoardTools(
  server: McpServer,
  deps: Pick<McpToolDeps, "boardService">,
  appResourceUri: string,
): void {
  const { boardService } = deps;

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
          resourceUri: appResourceUri,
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
    withErrorHandling(async ({ boardId }) => {
      const view = await boardService.getViewPayload(boardId);
      return okViewResult(formatBoardSummaryText(view), view);
    }),
  );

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
    withErrorHandling(async () => {
      const result = await boardService.listBoards();
      const text = result.boards
        .map(
          (b) =>
            `- ${b.name} (${b.id})${b.id === result.activeBoardId ? " [active]" : ""}: ${b.cardCount} cards across ${b.columnCount} columns`,
        )
        .join("\n");
      return okJsonResult(text, { ...result });
    }),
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
    withErrorHandling(async ({ boardId }) => {
      const view = await boardService.getViewPayload(boardId);
      return okViewResult(formatBoardSummaryText(view), view);
    }),
  );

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
    withErrorHandling(async (args) => {
      const view = await boardService.createBoard(args);
      return okViewResult(
        `Created board "${view.board.name}" (${view.board.id}).`,
        view,
      );
    }),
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
    withErrorHandling(async (args) => {
      const view = await boardService.updateBoard(args);
      return okViewResult(`Updated board "${view.board.name}".`, view);
    }),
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
    withErrorHandling(async ({ boardId }) => {
      const view = await boardService.deleteBoard(boardId);
      return okViewResult(
        `Deleted board ${boardId}. Active board: ${view.board.name}.`,
        view,
      );
    }),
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
    withErrorHandling(async ({ boardId, columns }) => {
      const view = await boardService.saveColumns(boardId, columns);
      return okViewResult(
        `Saved ${view.board.columns.length} columns for "${view.board.name}".`,
        view,
      );
    }),
  );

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
    withErrorHandling(async ({ boardId }) => {
      const overview = await boardService.getOverview(boardId);
      const summary = [
        `Project: ${overview.project.name} (${overview.project.id})`,
        `Cards: ${overview.counts.tasks} tasks, ${overview.counts.ideas} ideas, ${overview.counts.notes} notes (${overview.counts.blockedTasks} blocked)`,
        `Active runs: ${overview.counts.activeAgentRuns} | Pending instructions: ${overview.counts.pendingInstructions} | Proposed decisions: ${overview.counts.proposedDecisions}`,
      ].join("\n");
      return okJsonResult(summary, overview);
    }),
  );

  registerAppTool(
    server,
    "kanban_pick_workspace",
    {
      title: "Pick workspace folder",
      description:
        "Open the native macOS folder picker and return the selected directory path.",
      inputSchema: {},
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    withErrorHandling(async () => {
      const picked = await pickWorkspaceDirectory();
      const text = picked.cancelled
        ? "Folder selection cancelled."
        : `Selected workspace: ${picked.path}`;
      return okJsonResult(text, picked);
    }),
  );
}

const execFileAsync = promisify(execFile);

export type FolderPickerRunner = () => Promise<{ stdout: string }>;

export async function pickWorkspaceDirectory(
  runner?: FolderPickerRunner,
  platform: NodeJS.Platform = process.platform,
): Promise<PickWorkspaceResult> {
  if (platform !== "darwin") {
    throw new Error(
      `Native folder picker is only supported on macOS (current platform: ${platform}).`,
    );
  }

  const runPicker: FolderPickerRunner =
    runner ??
    (() =>
      execFileAsync(
        "osascript",
        [
          "-e",
          'POSIX path of (choose folder with prompt "Select workspace folder")',
        ],
        { timeout: 120_000 },
      ));

  try {
    const { stdout } = await runPicker();
    const trimmed = stdout.trim().replace(/\/+$/, "");
    if (!trimmed) {
      return { path: null, cancelled: true };
    }
    return { path: trimmed, cancelled: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const stderr =
      typeof err === "object" && err !== null && "stderr" in err
        ? String((err as { stderr?: unknown }).stderr ?? "")
        : "";
    if (
      message.includes("User canceled") ||
      stderr.includes("User canceled") ||
      stderr.includes("(-128)")
    ) {
      return { path: null, cancelled: true };
    }
    throw err;
  }
}
