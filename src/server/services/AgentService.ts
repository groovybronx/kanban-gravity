import crypto from "node:crypto";
import {
  AGENT_RUN_CONCURRENCY_EXCLUSIVE_STATUSES,
  type AgentRunTransitionActor,
  validateAgentRunTransition,
} from "../../shared/agentRunState.js";
import { normalizeStringList } from "../../shared/defaults.js";
import {
  MAX_AGENT_RUNS,
  MAX_RUN_BRANCH_LENGTH,
  MAX_RUN_SHA_LENGTH,
  type AgentRun,
  type AgentRunStatus,
  type Board,
  type ProjectCard,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import { KanbanStoreError } from "../storageUtils.js";
import type { ActivityService } from "./ActivityService.js";
import {
  findActiveTaskOrThrow,
  sanitizeLinkedFiles,
  setCardBlockedState,
} from "./cardDomainHelpers.js";
import { type GitService, isDetachedHeadBranch } from "./GitService.js";
import {
  advanceTaskStageInBoard,
  advanceTaskToNextStageInBoard,
  noTransitionResult,
  type StageTransitionResult,
} from "./taskStageTransition.js";

function assertAgentRunTransition(
  run: Pick<AgentRun, "id" | "taskId" | "status">,
  to: AgentRunStatus,
  options: { actor?: AgentRunTransitionActor; reason?: string | null } = {},
): void {
  const result = validateAgentRunTransition(run.status, to, options);
  if (!result.ok) {
    console.error(
      JSON.stringify({
        event: "agent_run_transition_rejected",
        runId: run.id,
        taskId: run.taskId,
        from: run.status,
        to,
        code: result.code,
      }),
    );
    throw new KanbanStoreError(result.code, result.message);
  }
}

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

function pruneAgentRuns(board: Board): void {
  if (board.agentRuns.length <= MAX_AGENT_RUNS) {
    return;
  }
  const idxToDrop = [...board.agentRuns]
    .reverse()
    .findIndex((r) => r.status === "approved" || r.status === "failed");
  if (idxToDrop !== -1) {
    board.agentRuns.splice(board.agentRuns.length - 1 - idxToDrop, 1);
  } else {
    board.agentRuns.pop();
  }
}

function doesWorkspaceMatchGitHead(
  board: Board,
  gitHead: {
    inspectedBoardId: string | null;
    inspectedWorkspacePath: string | null;
  },
): boolean {
  return (
    gitHead.inspectedBoardId === null ||
    (board.id === gitHead.inspectedBoardId &&
      board.workspacePath === gitHead.inspectedWorkspacePath)
  );
}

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

  const { files } = sanitizeLinkedFiles(run.touchedFiles, {
    existingFiles: card.linkedFiles,
  });
  if (files.length !== card.linkedFiles.length) {
    card.linkedFiles = files;
    card.updatedAt = now;
  }
}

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

function findAgentRunOrThrow(
  board: Board,
  runId: string,
  taskId?: string,
): AgentRun {
  const run = board.agentRuns.find((r) =>
    taskId ? r.id === runId && r.taskId === taskId : r.id === runId,
  );
  if (!run) {
    throw new KanbanStoreError(
      "AGENT_RUN_NOT_FOUND",
      taskId
        ? `AgentRun "${runId}" not found for task "${taskId}".`
        : `AgentRun "${runId}" not found.`,
    );
  }
  return run;
}

function resolveStartRunStageTransition(
  board: Board,
  task: ProjectCard,
  runStatus: AgentRunStatus,
  autoAdvance: boolean | undefined,
  now: string,
): StageTransitionResult {
  if (autoAdvance === false || runStatus === "queued") {
    return noTransitionResult(task, "opted_out");
  }
  return advanceTaskStageInBoard(board, task, "develop", {
    actor: "agent",
    now,
  });
}

interface GitHeadSnapshot {
  gitBranch: string | null;
  gitCommitSha: string | null;
  inspectedBoardId: string | null;
  inspectedWorkspacePath: string | null;
}

function applyGitHeadSnapshot(
  board: Board,
  run: AgentRun,
  gitHead: GitHeadSnapshot,
  explicit: { gitBranch?: string | null; gitCommitSha?: string | null },
): void {
  const workspaceStillMatches = doesWorkspaceMatchGitHead(board, gitHead);

  if (explicit.gitBranch !== undefined && explicit.gitCommitSha !== undefined) {
    run.gitBranch = normalizeBranchForRun(explicit.gitBranch);
    run.gitCommitSha = normalizeShaForRun(explicit.gitCommitSha);
  } else if (explicit.gitBranch !== undefined) {
    run.gitBranch = normalizeBranchForRun(explicit.gitBranch);
    if (workspaceStillMatches && gitHead.gitCommitSha) {
      run.gitCommitSha = gitHead.gitCommitSha;
    }
  } else if (explicit.gitCommitSha !== undefined) {
    run.gitCommitSha = normalizeShaForRun(explicit.gitCommitSha);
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

  public async startRunWithTransition(input: StartAgentRunInput): Promise<{
    run: AgentRun;
    stageTransition: StageTransitionResult;
    alreadyActive?: boolean;
  }> {
    const gitHead = await this.resolveGitHead(
      input.boardId,
      input.gitBranch,
      input.gitCommitSha,
    );

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const task = findActiveTaskOrThrow(
        board,
        input.taskId,
        "Agent runs can only be started on task cards.",
      );

      const now = new Date().toISOString();
      const targetStatus = input.status ?? "running";
      const workspaceStillMatches = doesWorkspaceMatchGitHead(board, gitHead);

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

      // Deduplicate: reuse/promote a matching runId or any existing active run for this task.
      let existingRun: AgentRun | undefined;
      let alreadyActive = false;
      if (input.runId) {
        const byId = findAgentRunOrThrow(board, input.runId);
        if (byId.taskId !== task.id) {
          throw new KanbanStoreError(
            "INVALID_STATE",
            `AgentRun "${byId.id}" belongs to task "${byId.taskId}", not "${task.id}".`,
          );
        }
        assertAgentRunTransition(byId, targetStatus, { actor: "agent" });
        existingRun = byId;
        alreadyActive = byId.status === "running";
      } else {
        existingRun = board.agentRuns.find(
          (r) =>
            r.taskId === task.id &&
            AGENT_RUN_CONCURRENCY_EXCLUSIVE_STATUSES.includes(r.status),
        );
        if (existingRun) {
          if (existingRun.status === "blocked") {
            console.error(
              JSON.stringify({
                event: "agent_run_concurrency_conflict",
                taskId: task.id,
                existingRunId: existingRun.id,
                existingStatus: existingRun.status,
              }),
            );
            throw new KanbanStoreError(
              "INVALID_STATE",
              `Task "${task.id}" already has an active AgentRun "${existingRun.id}" in status "${existingRun.status}". Resolve or fail it before starting a new run.`,
            );
          }
          alreadyActive = existingRun.status === "running";
          if (alreadyActive) {
            console.warn(
              JSON.stringify({
                event: "agent_run_deduplicated",
                taskId: task.id,
                existingRunId: existingRun.id,
                status: existingRun.status,
              }),
            );
          }
        }
      }

      if (existingRun) {
        if (alreadyActive) {
          // Duplicate start of a running run: report reuse without overwriting
          // the original caller's summary, session, conversation, or git metadata.
          return {
            run: existingRun,
            stageTransition: noTransitionResult(
              task,
              "concurrent_active_run",
            ),
            alreadyActive,
          };
        }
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

        const stageTransition = resolveStartRunStageTransition(
          board,
          task,
          existingRun.status,
          input.autoAdvance,
          now,
        );

        return { run: existingRun, stageTransition, alreadyActive };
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
      pruneAgentRuns(board);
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

      const stageTransition = resolveStartRunStageTransition(
        board,
        task,
        run.status,
        input.autoAdvance,
        now,
      );

      return { run, stageTransition };
    });
  }

  public async updateRun(input: UpdateAgentRunInput): Promise<AgentRun> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const run = findAgentRunOrThrow(board, input.runId);
      const taskCard = findActiveTaskOrThrow(
        board,
        run.taskId,
        "Agent runs can only be updated for active (non-archived) task cards.",
      );
      const targetStatus = input.status ?? run.status;
      assertAgentRunTransition(run, targetStatus, {
        actor: "agent",
        reason: input.error ?? run.error ?? input.summary ?? run.summary,
      });

      const previousStatus = run.status;
      if (input.status !== undefined) {
        run.status = input.status;
      }
      if (input.summary !== undefined) {
        run.summary = input.summary.trim();
      }
      const now = new Date().toISOString();
      if (input.touchedFiles !== undefined) {
        run.touchedFiles = normalizeStringList(input.touchedFiles);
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
          setCardBlockedState(board, taskCard, true, run.blockerReason);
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
          setCardBlockedState(board, taskCard, false, null);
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
      const run = findAgentRunOrThrow(board, input.runId);
      const task = findActiveTaskOrThrow(
        board,
        run.taskId,
        "Agent runs can only be completed for active (non-archived) task cards.",
      );
      const targetStatus = input.status ?? "awaiting_review";
      assertAgentRunTransition(run, targetStatus, {
        actor: "agent",
        reason: input.error ?? run.error ?? input.summary,
      });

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
        run.touchedFiles = normalizeStringList(input.touchedFiles);
      }
      applyGitHeadSnapshot(board, run, gitHead, input);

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

      let stageTransition: StageTransitionResult;
      if (input.autoAdvance === false) {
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
      const run = findAgentRunOrThrow(board, runId);
      const task = findActiveTaskOrThrow(
        board,
        run.taskId,
        "Agent runs can only be approved for active (non-archived) task cards.",
      );
      assertAgentRunTransition(run, "approved", { actor: "user" });

      const now = new Date().toISOString();
      run.status = "approved";
      if (!run.completedAt) {
        run.completedAt = now;
      }

      const stageTransition = advanceTaskToNextStageInBoard(board, task, {
        actor: "user",
        now,
        allowDone: true,
      });

      board.updatedAt = now;
      this.activity.appendEvent(
        board,
        {
          cardId: run.taskId,
          eventType: "AgentRunApproved",
          actor: "user",
          payload: {
            runId: run.id,
            moved: stageTransition.moved,
            fromColumnId: stageTransition.fromColumnId,
            toColumnId: stageTransition.toColumnId,
            ...(stageTransition.skippedReason
              ? { skippedReason: stageTransition.skippedReason }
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
      const card = findActiveTaskOrThrow(
        board,
        input.taskId,
        "Blockers can only be reported on task cards.",
      );

      const now = new Date().toISOString();
      let run = input.runId
        ? findAgentRunOrThrow(board, input.runId, card.id)
        : board.agentRuns.find(
            (r) =>
              r.taskId === card.id &&
              AGENT_RUN_CONCURRENCY_EXCLUSIVE_STATUSES.includes(r.status),
          );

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
        pruneAgentRuns(board);
      } else {
        assertAgentRunTransition(run, "blocked", { actor: "agent", reason });
        run.status = "blocked";
        run.blockerReason = reason;
        run.completedAt = now;
        if (input.summary) {
          run.summary = input.summary.trim();
        }
      }

      setCardBlockedState(board, card, true, reason);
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
