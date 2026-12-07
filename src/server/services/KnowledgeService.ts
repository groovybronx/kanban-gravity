import crypto from "node:crypto";
import type {
  ActivityEvent,
  AgentRun,
  Decision,
  DecisionStatus,
  Message,
  PendingInstruction,
  ProjectCard,
} from "../../shared/types.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import { KanbanStoreError } from "../store.js";
import type { ActivityService } from "./ActivityService.js";

export interface ProposeDecisionInput {
  boardId?: string;
  title: string;
  description?: string;
  rationale?: string;
  proposedBy: string;
  tags?: string[];
}

export interface ProjectContextBundle {
  project: {
    id: string;
    name: string;
    description: string;
    workspacePath: string | null;
  };
  activeTask: ProjectCard | null;
  linkedCards: ProjectCard[];
  approvedDecisions: Decision[];
  pinnedNotes: ProjectCard[];
  recentMessages: Message[];
  pendingInstructions: PendingInstruction[];
  activeAgentRuns: AgentRun[];
  recentActivity: ActivityEvent[];
}

export class KnowledgeService {
  private readonly repo: StoreRepository;
  private readonly activity: ActivityService;

  constructor(repo: StoreRepository, activity: ActivityService) {
    this.repo = repo;
    this.activity = activity;
  }

  /**
   * Propose a project decision. Always starts as `"proposed"` and `approvedBy: null`
   * so an AI agent can never auto-approve its own proposal.
   */
  public async proposeDecision(input: ProposeDecisionInput): Promise<Decision> {
    const trimmedTitle = input.title.trim();
    if (!trimmedTitle) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        "Decision title cannot be empty.",
      );
    }

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const now = new Date().toISOString();
      const decision: Decision = {
        id: `dec-${crypto.randomBytes(5).toString("hex")}`,
        projectId: board.id,
        title: trimmedTitle,
        description: input.description?.trim() ?? "",
        rationale: input.rationale?.trim() ?? "",
        status: "proposed",
        proposedBy: input.proposedBy.trim() || "agent",
        approvedBy: null,
        supersededById: null,
        tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
        createdAt: now,
        updatedAt: now,
      };

      board.decisions.unshift(decision);
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: null,
          eventType: "DecisionProposed",
          actor: decision.proposedBy,
          payload: { decisionId: decision.id, title: decision.title },
        },
        now,
      );

      return decision;
    });
  }

  public async approveDecision(
    boardId: string | undefined,
    decisionId: string,
    approvedBy: string = "user",
  ): Promise<Decision> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const decision = board.decisions.find((d) => d.id === decisionId);
      if (!decision) {
        throw new KanbanStoreError(
          "DECISION_NOT_FOUND",
          `Decision "${decisionId}" not found.`,
        );
      }
      if (decision.status !== "proposed") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Decision "${decisionId}" cannot be approved from status "${decision.status}".`,
        );
      }

      const now = new Date().toISOString();
      decision.status = "approved";
      decision.approvedBy = approvedBy.trim() || "user";
      decision.updatedAt = now;
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: null,
          eventType: "DecisionApproved",
          actor: decision.approvedBy,
          payload: { decisionId: decision.id, title: decision.title },
        },
        now,
      );

      return decision;
    });
  }

  public async rejectDecision(
    boardId: string | undefined,
    decisionId: string,
    rejectedBy: string = "user",
  ): Promise<Decision> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      const decision = board.decisions.find((d) => d.id === decisionId);
      if (!decision) {
        throw new KanbanStoreError(
          "DECISION_NOT_FOUND",
          `Decision "${decisionId}" not found.`,
        );
      }
      if (decision.status !== "proposed") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Decision "${decisionId}" cannot be rejected from status "${decision.status}".`,
        );
      }

      const now = new Date().toISOString();
      decision.status = "rejected";
      decision.approvedBy = null;
      decision.updatedAt = now;
      board.updatedAt = now;

      this.activity.appendEvent(
        board,
        {
          cardId: null,
          eventType: "DecisionRejected",
          actor: rejectedBy.trim() || "user",
          payload: { decisionId: decision.id, title: decision.title },
        },
        now,
      );

      return decision;
    });
  }

  public async supersedeDecision(
    boardId: string | undefined,
    decisionId: string,
    supersededById: string,
  ): Promise<Decision> {
    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, boardId);
      if (decisionId === supersededById) {
        throw new KanbanStoreError(
          "INVALID_INPUT",
          "A decision cannot supersede itself.",
        );
      }
      const decision = board.decisions.find((d) => d.id === decisionId);
      if (!decision) {
        throw new KanbanStoreError(
          "DECISION_NOT_FOUND",
          `Decision "${decisionId}" not found.`,
        );
      }
      if (decision.status !== "approved") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Only approved decisions can be superseded (got "${decision.status}").`,
        );
      }
      const replacement = board.decisions.find((d) => d.id === supersededById);
      if (!replacement) {
        throw new KanbanStoreError(
          "DECISION_NOT_FOUND",
          `Superseding decision "${supersededById}" not found.`,
        );
      }
      if (replacement.status !== "approved") {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Replacement decision "${supersededById}" must be approved (got "${replacement.status}").`,
        );
      }

      const now = new Date().toISOString();
      decision.status = "superseded";
      decision.supersededById = replacement.id;
      decision.updatedAt = now;
      board.updatedAt = now;
      return decision;
    });
  }

  public async searchKnowledge(
    boardId?: string,
    query?: string,
    status?: DecisionStatus,
  ): Promise<{ decisions: Decision[]; notes: ProjectCard[] }> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);
    const q = query?.trim().toLowerCase() ?? "";

    const decisions = board.decisions.filter((d) => {
      if (status && d.status !== status) {
        return false;
      }
      if (!q) {
        return true;
      }
      return [d.title, d.description, d.rationale, ...d.tags]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    const notes = board.cards.filter((c) => {
      if (c.type !== "note" || c.archivedAt !== null) {
        return false;
      }
      if (!q) {
        return true;
      }
      return [c.title, c.description, c.notes, ...c.tags]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    return { decisions, notes };
  }

  /**
   * ContextBuilder: assemble relevant, bounded project knowledge and task context
   * without dumping archived/rejected items or unrelated noise.
   */
  public async buildContext(
    boardId?: string,
    taskId?: string,
  ): Promise<ProjectContextBundle> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);

    const activeTask = taskId
      ? (board.cards.find((c) => c.id === taskId) ?? null)
      : null;

    if (taskId && !activeTask) {
      throw new KanbanStoreError(
        "CARD_NOT_FOUND",
        `Card "${taskId}" not found in board "${board.name}".`,
      );
    }

    const linkedIdSet = new Set(activeTask?.linkedCardIds ?? []);
    const linkedCards = board.cards.filter(
      (c) => linkedIdSet.has(c.id) && c.archivedAt === null,
    );

    const approvedDecisions = board.decisions
      .filter((d) => d.status === "approved")
      .slice(0, 15);

    const pinnedNotes = board.cards
      .filter(
        (c) =>
          c.type === "note" &&
          c.archivedAt === null &&
          (c.pinned || c.favorite) &&
          !linkedIdSet.has(c.id),
      )
      .slice(0, 10);

    const recentMessages = (
      activeTask
        ? board.messages.filter(
            (m) => m.cardId === activeTask.id || m.cardId === null,
          )
        : board.messages
    ).slice(-12);

    const pendingInstructions = board.pendingInstructions.filter(
      (ins) =>
        (ins.status === "queued" ||
          ins.status === "delivered" ||
          ins.status === "failed") &&
        (!activeTask || ins.taskId === null || ins.taskId === activeTask.id),
    );

    const activeAgentRuns = board.agentRuns.filter(
      (run) =>
        (run.status === "queued" ||
          run.status === "running" ||
          run.status === "awaiting_review" ||
          run.status === "blocked") &&
        (!activeTask || run.taskId === activeTask.id),
    );

    const recentActivity = (
      activeTask
        ? board.activityEvents.filter((evt) => evt.cardId === activeTask.id)
        : board.activityEvents
    ).slice(0, 15);

    return {
      project: {
        id: board.id,
        name: board.name,
        description: board.description,
        workspacePath: board.workspacePath,
      },
      activeTask,
      linkedCards,
      approvedDecisions,
      pinnedNotes,
      recentMessages,
      pendingInstructions,
      activeAgentRuns,
      recentActivity,
    };
  }
}
