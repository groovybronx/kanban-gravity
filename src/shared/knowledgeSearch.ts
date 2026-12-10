import type {
  Board,
  Decision,
  DecisionStatus,
  KnowledgeCategory,
  Message,
  ProjectCard,
} from "./types.js";

export interface SearchKnowledgeOptions {
  query?: string;
  status?: DecisionStatus;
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

export interface DecisionGraphChain {
  target: Decision | null;
  predecessors: Decision[];
  successors: Decision[];
  nodes: Decision[];
  hasCycle: boolean;
}

export function tokenizeKnowledgeQuery(query: string): string[] {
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

export function scoreWeightedFields(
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
      if (field.text.toLowerCase().includes(token)) {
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

/**
 * Shared local weighted search across board decisions, cards, notes, and messages.
 *
 * Retained as the canonical search engine for both `KnowledgeService.searchKnowledge` (server)
 * and `GlobalSearchModal` (UI) instead of SQLite FTS5 because it runs identically in browser and
 * Node contexts, supports partial-token substring matching (e.g. card keys like `KBG-12`),
 * weighted field scoring, tag/category filtering, and decision approval-status filtering.
 */
export function searchBoardKnowledge(
  board: Board,
  options: SearchKnowledgeOptions = {},
): SearchKnowledgeResult {
  const tokens = tokenizeKnowledgeQuery(options.query ?? "");
  const requiredTags = (options.tags ?? [])
    .map((t) => t.trim().toLowerCase().replace(/^#/, ""))
    .filter(Boolean);
  const categoryFilter = options.category ?? null;
  const limit = options.limit ?? 20;

  const hasRequiredTags = (itemTags: string[]): boolean => {
    if (requiredTags.length === 0) {
      return true;
    }
    const normalized = new Set(itemTags.map((t) => t.toLowerCase()));
    return requiredTags.every((req) => normalized.has(req));
  };

  const scoredDecisions = board.decisions
    .filter((d) => {
      if (options.status && d.status !== options.status) {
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
        { text: d.id, weight: 4 },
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
        { text: c.id, weight: 4 },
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
  const matchedCardIdSet = new Set(scoredCards.map((c) => c.id));
  const hasCardScopedFilters =
    requiredTags.length > 0 || categoryFilter !== null;

  const scoredMessages = options.includeMessages
    ? board.messages
        .filter((m) => {
          if (!hasCardScopedFilters) {
            return true;
          }
          return m.cardId !== null && matchedCardIdSet.has(m.cardId);
        })
        .map((m) => ({
          item: m,
          score: scoreWeightedFields(tokens, [{ text: m.content, weight: 2 }]),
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
    decisions: scoredDecisions.slice(0, limit),
    notes: notes.slice(0, limit),
    cards: scoredCards.slice(0, limit),
    messages: scoredMessages.slice(0, limit),
  };
}

/**
 * Cycle-safe graph traversal collecting all incoming predecessors (including
 * multi-branch replacements) and outgoing successors without duplicating nodes.
 */
export function getDecisionGraphChain(
  decisions: Decision[],
  decisionId: string,
): DecisionGraphChain {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const target = byId.get(decisionId) ?? null;
  if (!target) {
    return {
      target: null,
      predecessors: [],
      successors: [],
      nodes: [],
      hasCycle: false,
    };
  }

  const visited = new Set<string>([target.id]);
  let hasCycle = false;

  // Collect all incoming predecessors via BFS
  const predecessors: Decision[] = [];
  const queue: string[] = [target.id];
  while (queue.length > 0) {
    const currentId = queue.shift();
    if (!currentId) continue;
    for (const candidate of decisions) {
      if (candidate.supersededById === currentId) {
        if (visited.has(candidate.id)) {
          hasCycle = true;
          continue;
        }
        visited.add(candidate.id);
        predecessors.push(candidate);
        queue.push(candidate.id);
      }
    }
  }
  predecessors.reverse();

  // Collect outgoing successors using the same shared visited Set
  const successors: Decision[] = [];
  let nextId: string | null = target.supersededById;
  while (nextId) {
    if (visited.has(nextId)) {
      hasCycle = true;
      break;
    }
    visited.add(nextId);
    const nextDec = byId.get(nextId);
    if (!nextDec) {
      break;
    }
    successors.push(nextDec);
    nextId = nextDec.supersededById;
  }

  return {
    target,
    predecessors,
    successors,
    nodes: [...predecessors, target, ...successors],
    hasCycle,
  };
}

/** Return whether a card matches a lowercase search query across its key fields. */
export function matchesCardQuery(
  card: Pick<ProjectCard, "id" | "title" | "description" | "notes" | "tags">,
  query: string,
  options: { includeNotes?: boolean } = {},
): boolean {
  if (!query) return true;
  const parts = [card.id, card.title, card.description];
  if (options.includeNotes) {
    parts.push(card.notes);
  }
  parts.push(...card.tags);
  return parts.join(" ").toLowerCase().includes(query);
}
