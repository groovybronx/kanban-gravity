import crypto from "node:crypto";
import type {
  AgentRun,
  AgentRunStatus,
  Board,
  ProjectCard,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import { KanbanStoreError } from "../store.js";
import type { ActivityService } from "./ActivityService.js";
import { type GitService, isDetachedHeadBranch } from "./GitService.js";
import {
  advanceTaskStageInBoard,
  advanceTaskToNextStageInBoard,
  type StageTransitionResult,
} from "./taskStageTransition.js";

export interface StartAgentRunInput {
  boardId?: string;
  taskId: string;
  runId?: string;
  status?: "queued" | "running";
  agentSessionId?: string | null;
  conversationId?: string | null;
  summary?: string;
  autoAdvance?: boolean;
  gitBranch?: string | null;
  gitCommitSha?: string | null;
}

export interface UpdateAgentRunInput {
  boardId?: string;
  runId: string;
  status?: AgentRunStatus;
  summary?: string;
  touchedFiles?: string[];
  error?: string | null;
  blockerReason?: string | null;
  gitBranch?: string | null;
  gitCommitSha?: string | null;
}

export interface CompleteAgentRunInput {
  boardId?: string;
  runId: string;
  status?: "awaiting_review" | "failed";
  summary: string;
  result?: string | null;
  error?: string | null;
  touchedFiles?: string[];
  autoAdvance?: boolean;
  gitBranch?: string | null;
  gitCommitSha?: string | null;
}

export interface ReportBlockerInput {
  boardId?: string;
  runId?: string;
  taskId: string;
  blockerReason: string;
  summary?: string;
}

const MAX_CARD_LINKED_FILES = 30;
const MAX_LINKED_FILE_LENGTH = 500;

/**
 * Appends any paths from `run.touchedFiles` that are missing from the target
 * card's `linkedFiles`, preserving existing entries and respecting schema bounds.
 */
function syncTouchedFilesToCard(
  board: Board,
  run: AgentRun,
  now: string,
): void {
  if (run.touchedFiles.length === 0) {
    return;
  }
  const card = board.cards.find((c) => c.id === run.taskId);
  if (!card || card.archivedAt !== null) {
    return;
  }

  const existing = new Set(card.linkedFiles);
  let changed = false;
  for (const rawPath of run.touchedFiles) {
    if (card.linkedFiles.length >= MAX_CARD_LINKED_FILES) {
      break;
    }
    const filePath = rawPath.trim();
    if (
      !filePath ||
      filePath.length > MAX_LINKED_FILE_LENGTH ||
      existing.has(filePath)
    ) {
      continue;
    }
    existing.add(filePath);
    card.linkedFiles.push(filePath);
    changed = true;
  }

  if (changed) {
    card.updatedAt = now;
  }
}

const MAX_RUN_BRANCH_LENGTH = 200;
const MAX_RUN_SHA_LENGTH = 64;

function normalizeBranchForRun(
  branch: string | null | undefined,
): string | null {
  const trimmed = branch?.trim() || "";
  if (
    !trimmed ||
    isDetachedHeadBranch(trimmed) ||
    trimmed.length > MAX_RUN_BRANCH_LENGTH
  ) {
    return null;
  }
  return trimmed;
}

function normalizeShaForRun(sha: string | null | undefined): string | null {
  const trimmed = sha?.trim() || "";
  if (!trimmed || trimmed.length > MAX_RUN_SHA_LENGTH) {
    return null;
  }
  return trimmed;
}

function syncGitBranchToCard(board: Board, run: AgentRun, now: string): void {
  if (!run.gitBranch || isDetachedHeadBranch(run.gitBranch)) {
    return;
  }
  const card = board.cards.find((c) => c.id === run.taskId);
  if (!card || card.archivedAt !== null || card.gitBranch !== null) {
    return;
  }
  card.gitBranch = run.gitBranch;
  card.updatedAt = now;
}

export class AgentService {
  private readonly repo: StoreRepository;
  private readonly activity: ActivityService;
  private readonly gitService?: GitService;

  constructor(
    repo: StoreRepository,
    activity: ActivityService,
    gitService?: GitService,
  ) {
    this.repo = repo;
    this.activity = activity;
    this.gitService = gitService;
  }

  private async resolveGitHead(
    boardId: string | undefined,
    explicitBranch: string | null | undefined,
    explicitSha: string | null | undefined,
  ): Promise<{
    gitBranch: string | null;
    gitCommitSha: string | null;
    inspectedBoardId: string | null;
    inspectedWorkspacePath: string | null;
  }> {
    if (
      !this.gitService ||
      (explicitBranch !== undefined && explicitSha !== undefined)
    ) {
      return {
        gitBranch: normalizeBranchForRun(explicitBranch),
        gitCommitSha: normalizeShaForRun(explicitSha),
        inspectedBoardId: null,
        inspectedWorkspacePath: null,
      };
    }

    try {
      const data = await this.repo.read();
      const board = this.repo.resolveBoard(data, boardId);
      const head = await this.gitService.getHeadContextForPath(
        board.workspacePath,
      );
      return {
        gitBranch:
          explicitBranch !== undefined
            ? normalizeBranchForRun(explicitBranch)
            : normalizeBranchForRun(head.branch),
        gitCommitSha:
          explicitSha !== undefined
            ? normalizeShaForRun(explicitSha)
            : normalizeShaForRun(head.headSha),
        inspectedBoardId: board.id,
        inspectedWorkspacePath: board.workspacePath,
      };
    } catch {
      return {
        gitBranch: normalizeBranchForRun(explicitBranch),
        gitCommitSha: normalizeShaForRun(explicitSha),
        inspectedBoardId: null,
        inspectedWorkspacePath: null,
      };
    }
  }

  public async startRun(input: StartAgentRunInput): Promise<AgentRun> {
    const { run } = await this.startRunWithTransition(input);
    return run;
  }

  public async startRunWithTransition(
    input: StartAgentRunInput,
  ): Promise<{ run: AgentRun; stageTransition: StageTransitionResult }> {
    const gitHead = await this.resolveGitHead(
      input.boardId,
      input.gitBranch,
      input.gitCommitSha,
    );

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const task = board.cards.find((c) => c.id === input.taskId);
      if (!task) {
        throw new KanbanStoreError(
          "CARD_NOT_FOUND",
          `Task "${input.taskId}" not found in board "${board.name}".`,
        );
      }
      if (task.type !== "task") {
        throw new KanbanStoreError(
          "INVALID_CARD_TYPE",
          `Agent runs can only be started on task cards (got "${task.type}").`,
        );
      }
      if (task.archivedAt !== null) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Cannot start an agent run on archived task "${task.id}".`,
        );
      }

      const now = new Date().toISOString();
      const targetStatus = input.status ?? "running";
      const workspaceStillMatches =
        gitHead.inspectedBoardId === null ||
        (board.id === gitHead.inspectedBoardId &&
          board.workspacePath === gitHead.inspectedWorkspacePath);

      const resolvedBranch =
        input.gitBranch !== undefined
          ? normalizeBranchForRun(input.gitBranch)
          : workspaceStillMatches
            ? gitHead.gitBranch
            : null;
      const resolvedSha =
        input.gitCommitSha !== undefined
          ? normalizeShaForRun(input.gitCommitSha)
          : workspaceStillMatches
            ? gitHead.gitCommitSha
            : null;

      // Deduplicate: reuse/promote a matching runId or an existing queued/running run for this task.
      let existingRun: AgentRun | undefined;
      if (input.runId) {
        const byId = board.agentRuns.find((r) => r.id === input.runId);
        if (!byId) {
          throw new KanbanStoreError(
            "AGENT_RUN_NOT_FOUND",
            `AgentRun "${input.runId}" not found.`,
          );
        }
        if (byId.taskId !== task.id) {
          throw new KanbanStoreError(
            "INVALID_STATE",
            `AgentRun "${byId.id}" belongs to task "${byId.taskId}", not "${task.id}".`,
          );
        }
        if (byId.status !== "queued" && byId.status !== "running") {
          throw new KanbanStoreError(
            "INVALID_STATE",
            `AgentRun "${byId.id}" cannot be started from status "${byId.status}".`,
          );
        }
        existingRun = byId;
      } else {
        existingRun = board.agentRuns.find(
          (r) => r.taskId === task.id && r.status === "queued",
        );
      }

      if (existingRun) {
        const wasQueued = existingRun.status === "queued";
        if (targetStatus === "running") {
          existingRun.status = "running";
        }
        if (input.summary?.trim()) {
          existingRun.summary = input.summary.trim();
        }
        if (input.agentSessionId !== undefined) {
          existingRun.agentSessionId = input.agentSessionId?.trim() || null;
        }
        if (input.conversationId !== undefined) {
          existingRun.conversationId = input.conversationId?.trim() || null;
        }
        if (resolvedBranch) {
          existingRun.gitBranch = resolvedBranch;
        }
        if (resolvedSha) {
          existingRun.gitCommitSha = resolvedSha;
        }
        syncGitBranchToCard(board, existingRun, now);
        board.updatedAt = now;

        if (wasQueued && existingRun.status === "running") {
          this.activity.appendEvent(
            board,
            {
              cardId: task.id,
              eventType: "AgentRunStarted",
              actor: existingRun.agentSessionId ?? "agent",
              payload: { runId: existingRun.id, status: existingRun.status },
            },
            now,
          );
        }

        const shouldSkipAdvance =
          input.autoAdvance === false || existingRun.status === "queued";
        const stageTransition: StageTransitionResult = shouldSkipAdvance
          ? {
              moved: false,
              fromColumnId: task.columnId,
              toColumnId: task.columnId,
              taskStatus: task.taskStatus,
              skippedReason: "opted_out",
            }
          : advanceTaskStageInBoard(board, task, "develop", {
              actor: "agent",
              now,
            });

        return { run: existingRun, stageTransition };
      }

      const run: AgentRun = {
        id: `run-${crypto.randomBytes(6).toString("hex")}`,
        projectId: board.id,
        taskId: task.id,
        agentSessionId: input.agentSessionId?.trim() || null,
        status: targetStatus,
        startedAt: now,
        completedAt: null,
        summary:
          input.summary?.trim() ||
          (targetStatus === "queued"
            ? `Queued execution for ${task.id}`
            : `Started execution for ${task.id}`),
        result: null,
        error: null,
        blockerReason: null,
        touchedFiles: [],
        gitBranch: resolvedBranch,
        gitCommitSha: resolvedSha,
        conversationId: input.conversationId?.trim() || null,
      };

      syncGitBranchToCard(board, run, now);

      board.agentRuns.unshift(run);
      if (board.agentRuns.length > 500) {
        const idxToDrop = [...board.agentRuns]
          .reverse()
          .findIndex((r) => r.status === "approved" || r.status === "failed");
        if (idxToDrop !== -1) {
          board.agentRuns.splice(board.agentRuns.length - 1 - idxToDrop, 1);
        } else {
          board.agentRuns.pop();
        }
      }
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: task.id,
          eventType: "AgentRunStarted",
          actor: run.agentSessionId ?? "agent",
          payload: { runId: run.id, status: run.status },
        },
        now,
      );

      const shouldSkipAdvance =
        input.autoAdvance === false || run.status === "queued";
      const stageTransition: StageTransitionResult = shouldSkipAdvance
        ? {
            moved: false,
            fromColumnId: task.columnId,
            toColumnId: task.columnId,
            taskStatus: task.taskStatus,
            skippedReason: "opted_out",
          }
        : advanceTaskStageInBoard(board, task, "develop", {
            actor: "agent",
            now,
          });

      return { run, stageTransition };
    });
  }

  public async updateRun(input: UpdateAgentRunInput): Promise<AgentRun> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const run = board.agentRuns.find((r) => r.id === input.runId);
      if (!run) {
        throw new KanbanStoreError(
          "AGENT_RUN_NOT_FOUND",
          `AgentRun "${input.runId}" not found.`,
        );
      }
      if (
        run.status === "awaiting_review" ||
        run.status === "approved" ||
        run.status === "failed"
      ) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `AgentRun "${run.id}" cannot be updated from status "${run.status}".`,
        );
      }

      const previousStatus = run.status;
      if (input.status !== undefined) {
        if (input.status === "approved") {
          throw new KanbanStoreError(
            "FORBIDDEN_TRANSITION",
            "Agent runs can only be approved via human review (agent_approve_run).",
          );
        }
        run.status = input.status;
      }
      if (input.summary !== undefined) {
        run.summary = input.summary.trim();
      }
      const now = new Date().toISOString();
      if (input.touchedFiles !== undefined) {
        run.touchedFiles = input.touchedFiles
          .map((f) => f.trim())
          .filter(Boolean);
      }
      if (input.error !== undefined) {
        run.error = input.error;
      }
      if (input.gitBranch !== undefined) {
        run.gitBranch = normalizeBranchForRun(input.gitBranch);
      }
      if (input.gitCommitSha !== undefined) {
        run.gitCommitSha = normalizeShaForRun(input.gitCommitSha);
      }

      const taskCard = board.cards.find((c) => c.id === run.taskId);
      if (run.status === "blocked") {
        if (input.blockerReason !== undefined) {
          run.blockerReason = input.blockerReason?.trim() || null;
        } else if (previousStatus !== "blocked" || input.error !== undefined) {
          run.blockerReason =
            run.blockerReason?.trim() ||
            input.error?.trim() ||
            run.error?.trim() ||
            null;
        }
        if (taskCard) {
          taskCard.blocked = true;
          taskCard.blockerReason = run.blockerReason;
          taskCard.updatedAt = now;
        }
        if (previousStatus !== "blocked") {
          this.activity.appendEvent(
            board,
            {
              cardId: run.taskId,
              eventType: "AgentRunBlocked",
              actor: run.agentSessionId ?? "agent",
              payload: {
                runId: run.id,
                blockerReason: run.blockerReason,
              },
            },
            now,
          );
        }
      } else if (previousStatus === "blocked") {
        run.blockerReason = null;
        run.completedAt = null;
        const hasOtherBlockedRun = board.agentRuns.some(
          (r) =>
            r.id !== run.id &&
            r.taskId === run.taskId &&
            r.status === "blocked",
        );
        if (!hasOtherBlockedRun && taskCard) {
          taskCard.blocked = false;
          taskCard.blockerReason = null;
          taskCard.updatedAt = now;
        }
      } else if (input.blockerReason !== undefined) {
        run.blockerReason = input.blockerReason?.trim() || null;
      }

      syncTouchedFilesToCard(board, run, now);
      syncGitBranchToCard(board, run, now);
      board.updatedAt = now;
      return run;
    });
  }

  public async completeRun(input: CompleteAgentRunInput): Promise<AgentRun> {
    const { run } = await this.completeRunWithTransition(input);
    return run;
  }

  public async completeRunWithTransition(
    input: CompleteAgentRunInput,
  ): Promise<{ run: AgentRun; stageTransition: StageTransitionResult }> {
    const gitHead = await this.resolveGitHead(
      input.boardId,
      input.gitBranch,
      input.gitCommitSha,
    );

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const run = board.agentRuns.find((r) => r.id === input.runId);
      if (!run) {
        throw new KanbanStoreError(
          "AGENT_RUN_NOT_FOUND",
          `AgentRun "${input.runId}" not found.`,
        );
      }
      const targetStatus = input.status ?? "awaiting_review";
      if (
        run.status === "approved" ||
        run.status === "failed" ||
        (run.status === "blocked" && targetStatus !== "failed") ||
        (run.status === "awaiting_review" && targetStatus !== "failed")
      ) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `AgentRun "${run.id}" cannot be completed from status "${run.status}".`,
        );
      }

      const now = new Date().toISOString();
      run.status = targetStatus;
      run.completedAt = now;
      run.summary = input.summary.trim() || run.summary;
      if (input.result !== undefined) {
        run.result = input.result;
      }
      if (input.error !== undefined) {
        run.error = input.error;
      }
      if (input.touchedFiles !== undefined) {
        run.touchedFiles = input.touchedFiles
          .map((f) => f.trim())
          .filter(Boolean);
      }
      const workspaceStillMatches =
        gitHead.inspectedBoardId === null ||
        (board.id === gitHead.inspectedBoardId &&
          board.workspacePath === gitHead.inspectedWorkspacePath);

      if (input.gitBranch !== undefined && input.gitCommitSha !== undefined) {
        run.gitBranch = normalizeBranchForRun(input.gitBranch);
        run.gitCommitSha = normalizeShaForRun(input.gitCommitSha);
      } else if (input.gitBranch !== undefined) {
        run.gitBranch = normalizeBranchForRun(input.gitBranch);
        if (workspaceStillMatches && gitHead.gitCommitSha) {
          run.gitCommitSha = gitHead.gitCommitSha;
        }
      } else if (input.gitCommitSha !== undefined) {
        run.gitCommitSha = normalizeShaForRun(input.gitCommitSha);
        if (workspaceStillMatches && gitHead.gitBranch !== undefined) {
          run.gitBranch = gitHead.gitBranch;
        }
      } else if (
        workspaceStillMatches &&
        (gitHead.gitBranch !== null || gitHead.gitCommitSha !== null)
      ) {
        // Keep completion branch and SHA from the same checkout snapshot.
        run.gitBranch = gitHead.gitBranch;
        run.gitCommitSha = gitHead.gitCommitSha;
      }

      syncTouchedFilesToCard(board, run, now);
      syncGitBranchToCard(board, run, now);
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: run.taskId,
          eventType:
            targetStatus === "failed" ? "AgentRunFailed" : "AgentRunCompleted",
          actor: run.agentSessionId ?? "agent",
          payload: { runId: run.id, status: targetStatus },
        },
        now,
      );

      const task = board.cards.find((c) => c.id === run.taskId);
      let stageTransition: StageTransitionResult;
      if (!task || task.type !== "task" || task.archivedAt !== null) {
        stageTransition = {
          moved: false,
          fromColumnId: task?.columnId ?? "",
          toColumnId: task?.columnId ?? "",
          taskStatus: task?.taskStatus ?? "todo",
          skippedReason: "opted_out",
        };
      } else if (input.autoAdvance === false) {
        stageTransition = {
          moved: false,
          fromColumnId: task.columnId,
          toColumnId: task.columnId,
          taskStatus: task.taskStatus,
          skippedReason: "opted_out",
        };
      } else if (targetStatus === "failed") {
        stageTransition = {
          moved: false,
          fromColumnId: task.columnId,
          toColumnId: task.columnId,
          taskStatus: task.taskStatus,
          skippedReason: "run_failed",
        };
      } else if (
        board.agentRuns.some(
          (r) =>
            r.taskId === task.id &&
            r.id !== run.id &&
            (r.status === "running" || r.status === "queued"),
        )
      ) {
        stageTransition = {
          moved: false,
          fromColumnId: task.columnId,
          toColumnId: task.columnId,
          taskStatus: task.taskStatus,
          skippedReason: "concurrent_active_run",
        };
      } else {
        stageTransition = advanceTaskStageInBoard(board, task, "test", {
          actor: "agent",
          now,
        });
      }

      return { run, stageTransition };
    });
  }

  public async approveRun(
    boardId: string | undefined,
    runId: string,
  ): Promise<AgentRun> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const run = board.agentRuns.find((r) => r.id === runId);
      if (!run) {
        throw new KanbanStoreError(
          "AGENT_RUN_NOT_FOUND",
          `AgentRun "${runId}" not found.`,
        );
      }
      if (run.status !== "awaiting_review") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `AgentRun "${runId}" cannot be approved from status "${run.status}".`,
        );
      }

      const now = new Date().toISOString();
      run.status = "approved";
      if (!run.completedAt) {
        run.completedAt = now;
      }

      const task = board.cards.find((c) => c.id === run.taskId);
      let stageTransition: StageTransitionResult | undefined;
      if (task && task.type === "task" && task.archivedAt === null) {
        stageTransition = advanceTaskToNextStageInBoard(board, task, {
          actor: "user",
          now,
          allowDone: true,
        });
      }

      board.updatedAt = now;
      this.activity.appendEvent(
        board,
        {
          cardId: run.taskId,
          eventType: "AgentRunApproved",
          actor: "user",
          payload: {
            runId: run.id,
            ...(stageTransition
              ? {
                  moved: stageTransition.moved,
                  fromColumnId: stageTransition.fromColumnId,
                  toColumnId: stageTransition.toColumnId,
                  ...(stageTransition.skippedReason
                    ? { skippedReason: stageTransition.skippedReason }
                    : {}),
                }
              : {}),
          },
        },
        now,
      );
      return run;
    });
  }

  public async reportBlocker(
    input: ReportBlockerInput,
  ): Promise<{ run: AgentRun; card: ProjectCard }> {
    const reason = input.blockerReason.trim();
    if (!reason) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        "Blocker reason cannot be empty.",
      );
    }

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const card = board.cards.find((c) => c.id === input.taskId);
      if (!card) {
        throw new KanbanStoreError(
          "CARD_NOT_FOUND",
          `Task "${input.taskId}" not found in board "${board.name}".`,
        );
      }
      if (card.type !== "task") {
        throw new KanbanStoreError(
          "INVALID_CARD_TYPE",
          `Blockers can only be reported on task cards (got "${card.type}").`,
        );
      }
      if (card.archivedAt !== null) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Cannot report a blocker on archived task "${card.id}".`,
        );
      }

      const now = new Date().toISOString();
      let run = input.runId
        ? board.agentRuns.find(
            (r) => r.id === input.runId && r.taskId === card.id,
          )
        : board.agentRuns.find(
            (r) =>
              r.taskId === card.id &&
              (r.status === "running" || r.status === "queued"),
          );
      if (input.runId && !run) {
        throw new KanbanStoreError(
          "AGENT_RUN_NOT_FOUND",
          `AgentRun "${input.runId}" not found for task "${card.id}".`,
        );
      }

      if (!run) {
        run = {
          id: `run-${crypto.randomBytes(6).toString("hex")}`,
          projectId: board.id,
          taskId: card.id,
          agentSessionId: null,
          status: "blocked",
          startedAt: now,
          completedAt: now,
          summary: input.summary?.trim() || reason,
          result: null,
          error: null,
          blockerReason: reason,
          touchedFiles: [],
          gitBranch: null,
          gitCommitSha: null,
          conversationId: null,
        };
        board.agentRuns.unshift(run);
        if (board.agentRuns.length > 500) {
          const idxToDrop = [...board.agentRuns]
            .reverse()
            .findIndex((r) => r.status === "approved" || r.status === "failed");
          if (idxToDrop !== -1) {
            board.agentRuns.splice(board.agentRuns.length - 1 - idxToDrop, 1);
          } else {
            board.agentRuns.pop();
          }
        }
      } else {
        run.status = "blocked";
        run.blockerReason = reason;
        run.completedAt = now;
        if (input.summary) {
          run.summary = input.summary.trim();
        }
      }

      card.blocked = true;
      card.blockerReason = reason;
      card.updatedAt = now;
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: card.id,
          eventType: "AgentRunBlocked",
          actor: run.agentSessionId ?? "agent",
          payload: { runId: run.id, blockerReason: reason },
        },
        now,
      );

      return { run, card };
    });
  }
}
