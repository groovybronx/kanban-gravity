import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  MAX_AGENT_RUN_ERROR,
  MAX_AGENT_RUN_SUMMARY,
} from "../../shared/types.js";
import { formatStageTransitionNote } from "../formatters.js";
import {
  okJsonResult,
  withErrorHandling,
  type McpToolDeps,
} from "./registerTool.js";

export function registerAgentTools(
  server: McpServer,
  deps: Pick<McpToolDeps, "agentService">,
): void {
  const { agentService } = deps;

  registerAppTool(
    server,
    "agent_start_run",
    {
      title: "Start agent run",
      description:
        "Call when starting work on a task (pass runId if provided in the prompt) to track execution and auto-advance forward to the board's active execution column (pass autoAdvance: false for planning or in-stage runs).",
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
    withErrorHandling(async (args) => {
      const { run, stageTransition, alreadyActive } =
        await agentService.startRunWithTransition(args);
      const suffix = formatStageTransitionNote(
        run.taskId,
        stageTransition,
        "develop",
      );
      const message = alreadyActive
        ? `Agent run ${run.id} is already active (${run.status}) for task ${run.taskId}; reused existing run.${suffix}`
        : `Started agent run ${run.id} for task ${run.taskId}.${suffix}`;
      return okJsonResult(message, {
        run,
        stageTransition,
        ...(alreadyActive ? { alreadyActive: true } : {}),
      });
    }),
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
    withErrorHandling(async (args) => {
      const run = await agentService.updateRun(args);
      return okJsonResult(
        `Updated agent run ${run.id} (status: ${run.status}).`,
        { run },
      );
    }),
  );

  registerAppTool(
    server,
    "agent_complete_run",
    {
      title: "Complete agent run",
      description:
        "Call when task work finishes (defaults to awaiting_review, auto-advancing forward to the board's review column unless autoAdvance: false) or fails, with summary, result, and touchedFiles.",
      inputSchema: {
        boardId: z.string().optional(),
        runId: z.string().min(1),
        status: z.enum(["awaiting_review", "failed"]).optional(),
        summary: z.string().trim().min(1).max(MAX_AGENT_RUN_SUMMARY),
        result: z.string().max(10000).nullable().optional(),
        error: z.string().max(MAX_AGENT_RUN_ERROR).nullable().optional(),
        touchedFiles: z.array(z.string()).optional(),
        autoAdvance: z.boolean().optional(),
        gitBranch: z.string().max(200).nullable().optional(),
        gitCommitSha: z.string().max(64).nullable().optional(),
      },
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    withErrorHandling(async (args) => {
      const { run, stageTransition } =
        await agentService.completeRunWithTransition(args);
      const suffix = formatStageTransitionNote(
        run.taskId,
        stageTransition,
        "test",
      );
      return okJsonResult(
        `Completed agent run ${run.id} (status: ${run.status}).${suffix}`,
        { run, stageTransition },
      );
    }),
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
    withErrorHandling(async (args) => {
      const result = await agentService.reportBlocker(args);
      return okJsonResult(
        `Reported blocker on task ${result.card.id}: ${args.blockerReason}`,
        { ...result },
      );
    }),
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
    withErrorHandling(async ({ boardId, runId }) => {
      const run = await agentService.approveRun(boardId, runId);
      return okJsonResult(`Approved agent run ${run.id}.`, { run });
    }),
  );
}
