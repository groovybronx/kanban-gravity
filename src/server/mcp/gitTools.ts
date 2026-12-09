import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  CardLinkedFileSchema,
  MAX_CARD_LINKED_FILES,
} from "../../shared/types.js";
import {
  formatGitLinkSummaryText,
  formatGitStatusText,
} from "../formatters.js";
import {
  okJsonResult,
  withErrorHandling,
  type McpToolDeps,
} from "./registerTool.js";

export function registerGitTools(
  server: McpServer,
  deps: Pick<McpToolDeps, "gitService">,
): void {
  const { gitService } = deps;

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
    withErrorHandling(async ({ boardId, commitLimit }) => {
      const status = await gitService.getWorkspaceStatus(boardId, {
        commitLimit,
      });
      return okJsonResult(formatGitStatusText(status), { ...status });
    }),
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
        files: z
          .array(CardLinkedFileSchema)
          .max(MAX_CARD_LINKED_FILES)
          .optional(),
        runId: z.string().optional(),
        actor: z.string().max(100).optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async (args) => {
      const result = await gitService.linkGitToCard(args);
      return okJsonResult(formatGitLinkSummaryText(result, args.branch), {
        ...result,
      });
    }),
  );
}
