import crypto from "node:crypto";
import type {
  AgentRun,
  AgentRunStatus,
  ProjectCard,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import { KanbanStoreError } from "../store.js";
import type { ActivityService } from "./ActivityService.js";

export interface StartAgentRunInput {
  boardId?: string;
  taskId: string;
  agentSessionId?: string | null;
  conversationId?: string | null;
  summary?: string;
}

export interface UpdateAgentRunInput {
  boardId?: string;
  runId: string;
  status?: AgentRunStatus;
  summary?: string;
  touchedFiles?: string[];
  error?: string | null;
}

export interface CompleteAgentRunInput {
  boardId?: string;
  runId: string;
  status?: "awaiting_review" | "failed";
  summary: string;
  result?: string | null;
  error?: string | null;
  touchedFiles?: string[];
}

export interface ReportBlockerInput {
  boardId?: string;
  runId?: string;
  taskId: string;
  blockerReason: string;
  summary?: string;
}

export class AgentService {
  private readonly repo: StoreRepository;
  private readonly activity: ActivityService;

  constructor(repo: StoreRepository, activity: ActivityService) {
    this.repo = repo;
    this.activity = activity;
  }

  public async startRun(input: StartAgentRunInput): Promise<AgentRun> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const task = board.cards.find((c) => c.id === input.taskId);
      if (!task) {
        throw new KanbanStoreError(
          "CARD_NOT_FOUND",
          `Task "${input.taskId}" not found in board "${board.name}".`,
        );
      }

      const now = new Date().toISOString();
      const run: AgentRun = {
        id: `run-${crypto.randomBytes(6).toString("hex")}`,
        projectId: board.id,
        taskId: task.id,
        agentSessionId: input.agentSessionId?.trim() || null,
        status: "running",
        startedAt: now,
        completedAt: null,
        summary: input.summary?.trim() || `Started execution for ${task.id}`,
        result: null,
        error: null,
        blockerReason: null,
        touchedFiles: [],
        conversationId: input.conversationId?.trim() || null,
      };

      board.agentRuns.unshift(run);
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

      return run;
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

      if (input.status !== undefined) {
        run.status = input.status;
      }
      if (input.summary !== undefined) {
        run.summary = input.summary.trim();
      }
      if (input.touchedFiles !== undefined) {
        run.touchedFiles = input.touchedFiles
          .map((f) => f.trim())
          .filter(Boolean);
      }
      if (input.error !== undefined) {
        run.error = input.error;
      }

      board.updatedAt = new Date().toISOString();
      return run;
    });
  }

  public async completeRun(input: CompleteAgentRunInput): Promise<AgentRun> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const run = board.agentRuns.find((r) => r.id === input.runId);
      if (!run) {
        throw new KanbanStoreError(
          "AGENT_RUN_NOT_FOUND",
          `AgentRun "${input.runId}" not found.`,
        );
      }

      const now = new Date().toISOString();
      const targetStatus = input.status ?? "awaiting_review";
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

      return run;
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
      board.updatedAt = now;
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

      const now = new Date().toISOString();
      let run = input.runId
        ? board.agentRuns.find((r) => r.id === input.runId)
        : board.agentRuns.find(
            (r) =>
              r.taskId === card.id &&
              (r.status === "running" || r.status === "queued"),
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
          conversationId: null,
        };
        board.agentRuns.unshift(run);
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
