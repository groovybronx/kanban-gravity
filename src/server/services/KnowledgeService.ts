import crypto from "node:crypto";
import type {
  ActivityEvent,
  AgentRun,
  Board,
  Decision,
  DecisionStatus,
  KnowledgeCategory,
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
  category?: KnowledgeCategory | null;
  proposedBy: string;
  tags?: string[];
}

export interface SearchKnowledgeOptions {
  category?: KnowledgeCategory;
  tags?: string[];
  includeMessages?: boolean;
  limit?: number;
}

export interface SearchKnowledgeResult {
  decisions: Decision[];
  notes: ProjectCard[];
  cards: ProjectCard[];
  messages: Message[];
}

export interface BuildContextOptions {
  tokenBudget?: number;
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
  tokenEstimate?: number;
  truncated?: boolean;
}

function tokenizeQuery(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/[\s,;:/\\|]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
    ),
  );
}

function scoreWeightedFields(
  tokens: string[],
  fields: Array<{ text: string; weight: number }>,
): number {
  if (tokens.length === 0) {
    return 1;
  }
  let totalScore = 0;
  let matchedTokenCount = 0;
  for (const token of tokens) {
    let tokenScore = 0;
    for (const field of fields) {
      const lower = field.text.toLowerCase();
      if (lower.includes(token)) {
        tokenScore += field.weight;
      }
    }
    if (tokenScore > 0) {
      matchedTokenCount += 1;
      totalScore += tokenScore;
    }
  }
  if (matchedTokenCount === 0) {
    return 0;
  }
  const coverageBonus = matchedTokenCount === tokens.length ? 2 : 0;
  return totalScore + coverageBonus;
}

function estimateTokens(value: unknown): number {
  return Math.ceil(JSON.stringify(value).length / 4);
}

function scoreContextRelevance(
  tags: string[],
  category: string | null,
  activeTags: Set<string>,
  activeCategory: string | null,
  boosted: boolean,
  updatedAt: string,
): number {
  let score = boosted ? 5 : 0;
  for (const tag of tags) {
    if (activeTags.has(tag.toLowerCase())) {
      score += 10;
    }
  }
  if (
    activeCategory &&
    category &&
    category.toLowerCase() === activeCategory.toLowerCase()
  ) {
    score += 3;
  }
  const timestamp = Date.parse(updatedAt);
  if (!Number.isNaN(timestamp)) {
    score += timestamp / 1e15;
  }
  return score;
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
        category: input.category ?? null,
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

      const visited = new Set<string>([replacement.id]);
      let cursorId: string | null = replacement.supersededById;
      while (cursorId) {
        if (cursorId === decision.id) {
          throw new KanbanStoreError(
            "INVALID_STATE",
            `Superseding decision "${decision.id}" with "${replacement.id}" would create a cycle.`,
          );
        }
        if (visited.has(cursorId)) {
          break;
        }
        visited.add(cursorId);
        const nextDecision = board.decisions.find((d) => d.id === cursorId);
        cursorId = nextDecision?.supersededById ?? null;
      }

      const now = new Date().toISOString();
      decision.status = "superseded";
      decision.supersededById = replacement.id;
      decision.updatedAt = now;
      board.updatedAt = now;
      return decision;
    });
  }

  /**
   * Return the cycle-safe superseding chain for a decision, ordered from
   * earliest predecessor to latest replacement.
   */
  public getDecisionChain(board: Board, decisionId: string): Decision[] {
    const byId = new Map(board.decisions.map((d) => [d.id, d]));
    const target = byId.get(decisionId);
    if (!target) {
      return [];
    }

    const predecessors: Decision[] = [];
    const backVisited = new Set<string>([target.id]);
    let currentBack: Decision | undefined = target;
    while (currentBack) {
      const prev = board.decisions.find(
        (d) => d.supersededById === currentBack?.id && !backVisited.has(d.id),
      );
      if (!prev) {
        break;
      }
      backVisited.add(prev.id);
      predecessors.unshift(prev);
      currentBack = prev;
    }

    const successors: Decision[] = [];
    const forwardVisited = new Set<string>([target.id]);
    let nextId: string | null = target.supersededById;
    while (nextId && !forwardVisited.has(nextId)) {
      forwardVisited.add(nextId);
      const nextDec = byId.get(nextId);
      if (!nextDec) {
        break;
      }
      successors.push(nextDec);
      nextId = nextDec.supersededById;
    }

    return [...predecessors, target, ...successors];
  }

  public async searchKnowledge(
    boardId?: string,
    query?: string,
    status?: DecisionStatus,
    options?: SearchKnowledgeOptions,
  ): Promise<SearchKnowledgeResult> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);
    const tokens = tokenizeQuery(query ?? "");
    const requiredTags = (options?.tags ?? [])
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const categoryFilter = options?.category ?? null;
    const limit = options?.limit;

    const hasRequiredTags = (itemTags: string[]): boolean => {
      if (requiredTags.length === 0) {
        return true;
      }
      const normalized = new Set(itemTags.map((t) => t.toLowerCase()));
      return requiredTags.every((req) => normalized.has(req));
    };

    const scoredDecisions = board.decisions
      .filter((d) => {
        if (status && d.status !== status) {
          return false;
        }
        if (categoryFilter && d.category !== categoryFilter) {
          return false;
        }
        return hasRequiredTags(d.tags);
      })
      .map((d) => ({
        item: d,
        score: scoreWeightedFields(tokens, [
          { text: d.tags.join(" "), weight: 5 },
          { text: d.title, weight: 4 },
          { text: d.category ?? "", weight: 3 },
          { text: d.description, weight: 2 },
          { text: d.rationale, weight: 2 },
        ]),
      }))
      .filter((entry) => entry.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt),
      )
      .map((entry) => entry.item);

    const scoredCards = board.cards
      .filter((c) => {
        if (c.archivedAt !== null) {
          return false;
        }
        if (categoryFilter && c.category !== categoryFilter) {
          return false;
        }
        return hasRequiredTags(c.tags);
      })
      .map((c) => ({
        item: c,
        score: scoreWeightedFields(tokens, [
          { text: c.tags.join(" "), weight: 5 },
          { text: c.title, weight: 4 },
          { text: c.category ?? "", weight: 3 },
          { text: c.description, weight: 2 },
          { text: c.notes, weight: 1.5 },
          { text: c.explorationNotes, weight: 1 },
        ]),
      }))
      .filter((entry) => entry.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt),
      )
      .map((entry) => entry.item);

    const notes = scoredCards.filter((c) => c.type === "note");

    const scoredMessages = options?.includeMessages
      ? board.messages
          .map((m) => ({
            item: m,
            score: scoreWeightedFields(tokens, [
              { text: m.content, weight: 2 },
              { text: m.authorType, weight: 0.5 },
            ]),
          }))
          .filter((entry) => entry.score > 0)
          .sort(
            (a, b) =>
              b.score - a.score ||
              b.item.createdAt.localeCompare(a.item.createdAt),
          )
          .map((entry) => entry.item)
      : [];

    return {
      decisions: limit ? scoredDecisions.slice(0, limit) : scoredDecisions,
      notes: limit ? notes.slice(0, limit) : notes,
      cards: limit ? scoredCards.slice(0, limit) : scoredCards,
      messages: limit ? scoredMessages.slice(0, limit) : scoredMessages,
    };
  }

  /**
   * ContextBuilder: assemble relevant, bounded project knowledge and task context
   * without dumping archived/rejected items or unrelated noise.
   */
  public async buildContext(
    boardId?: string,
    taskId?: string,
    options?: BuildContextOptions,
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

    const activeTags = new Set(
      (activeTask?.tags ?? []).map((t) => t.toLowerCase()),
    );
    const activeCategory = activeTask?.category ?? null;
    const linkedIdSet = new Set(activeTask?.linkedCardIds ?? []);

    const allLinkedCards = board.cards
      .filter((c) => linkedIdSet.has(c.id) && c.archivedAt === null)
      .sort(
        (a, b) =>
          scoreContextRelevance(
            b.tags,
            b.category,
            activeTags,
            activeCategory,
            b.pinned || b.favorite,
            b.updatedAt,
          ) -
          scoreContextRelevance(
            a.tags,
            a.category,
            activeTags,
            activeCategory,
            a.pinned || a.favorite,
            a.updatedAt,
          ),
      );

    const allApprovedDecisions = board.decisions
      .filter((d) => d.status === "approved")
      .sort(
        (a, b) =>
          scoreContextRelevance(
            b.tags,
            b.category,
            activeTags,
            activeCategory,
            false,
            b.updatedAt,
          ) -
          scoreContextRelevance(
            a.tags,
            a.category,
            activeTags,
            activeCategory,
            false,
            a.updatedAt,
          ),
      );

    const allPinnedNotes = board.cards
      .filter(
        (c) =>
          c.type === "note" &&
          c.archivedAt === null &&
          (c.pinned || c.favorite) &&
          !linkedIdSet.has(c.id),
      )
      .sort(
        (a, b) =>
          scoreContextRelevance(
            b.tags,
            b.category,
            activeTags,
            activeCategory,
            true,
            b.updatedAt,
          ) -
          scoreContextRelevance(
            a.tags,
            a.category,
            activeTags,
            activeCategory,
            true,
            a.updatedAt,
          ),
      );

    const allRecentMessages = (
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

    const allActiveAgentRuns = board.agentRuns.filter(
      (run) =>
        (run.status === "queued" ||
          run.status === "running" ||
          run.status === "awaiting_review" ||
          run.status === "blocked") &&
        (!activeTask || run.taskId === activeTask.id),
    );

    const allRecentActivity = (
      activeTask
        ? board.activityEvents.filter((evt) => evt.cardId === activeTask.id)
        : board.activityEvents
    ).slice(0, 15);

    const project = {
      id: board.id,
      name: board.name,
      description: board.description,
      workspacePath: board.workspacePath,
    };

    const budget = options?.tokenBudget;
    if (!budget) {
      const bundle: ProjectContextBundle = {
        project,
        activeTask,
        linkedCards: allLinkedCards,
        approvedDecisions: allApprovedDecisions.slice(0, 15),
        pinnedNotes: allPinnedNotes.slice(0, 10),
        recentMessages: allRecentMessages,
        pendingInstructions,
        activeAgentRuns: allActiveAgentRuns,
        recentActivity: allRecentActivity,
      };
      bundle.tokenEstimate = estimateTokens(bundle);
      bundle.truncated = false;
      return bundle;
    }

    let usedTokens = estimateTokens({
      project,
      activeTask,
      pendingInstructions,
    });
    let truncated = false;

    const takeWithinBudget = <T>(items: T[]): T[] => {
      const selected: T[] = [];
      for (const item of items) {
        const cost = estimateTokens(item);
        if (usedTokens + cost <= budget) {
          usedTokens += cost;
          selected.push(item);
        } else {
          truncated = true;
        }
      }
      return selected;
    };

    const linkedCards = takeWithinBudget(allLinkedCards);
    const pinnedNotes = takeWithinBudget(allPinnedNotes.slice(0, 10));
    const approvedDecisions = takeWithinBudget(
      allApprovedDecisions.slice(0, 15),
    );
    const activeAgentRuns = takeWithinBudget(allActiveAgentRuns);
    const recentMessages = takeWithinBudget(allRecentMessages);
    const recentActivity = takeWithinBudget(allRecentActivity);

    return {
      project,
      activeTask,
      linkedCards,
      approvedDecisions,
      pinnedNotes,
      recentMessages,
      pendingInstructions,
      activeAgentRuns,
      recentActivity,
      tokenEstimate: usedTokens,
      truncated,
    };
  }
}
