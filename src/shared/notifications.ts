import type { AgentRun, Board, Card } from "./types.js";

export interface NotificationCounts {
  awaitingReviewRuns: number;
  blockedTasks: number;
  blockedRuns: number;
  blockedTotal: number;
  proposedDecisions: number;
  pendingInstructions: number;
  failedInstructions: number;
  totalAttention: number;
}

/**
 * Return active (non-archived) task cards that are currently marked blocked.
 */
export function getActiveBlockedTasks(board: Board): Card[] {
  return board.cards.filter(
    (card) => !card.archivedAt && card.type === "task" && card.blocked,
  );
}

/**
 * Return active blocked agent runs whose task card exists, is unarchived, and is still blocked
 * (or whose run was set to blocked directly via status update without completion).
 */
export function getActiveBlockedRuns(board: Board): AgentRun[] {
  const cardById = new Map(board.cards.map((card) => [card.id, card]));
  return board.agentRuns.filter((run) => {
    if (run.status !== "blocked") return false;
    const card = cardById.get(run.taskId);
    if (!card || card.archivedAt !== null) return false;
    return card.blocked || run.completedAt === null;
  });
}

/**
 * Compute in-app notification badge counts for items requiring human attention.
 */
export function computeNotificationCounts(board: Board): NotificationCounts {
  const awaitingReviewRuns = board.agentRuns.filter(
    (run) => run.status === "awaiting_review",
  ).length;

  const blockedTaskList = getActiveBlockedTasks(board);
  const blockedRunList = getActiveBlockedRuns(board);
  const blockedTaskIds = new Set<string>([
    ...blockedTaskList.map((card) => card.id),
    ...blockedRunList.map((run) => run.taskId),
  ]);

  const proposedDecisions = board.decisions.filter(
    (decision) => decision.status === "proposed",
  ).length;

  const failedInstructions = board.pendingInstructions.filter(
    (ins) => ins.status === "failed",
  ).length;

  const pendingInstructions = board.pendingInstructions.filter(
    (ins) => ins.status === "queued" || ins.status === "failed",
  ).length;

  const blockedTotal = blockedTaskIds.size;
  const totalAttention =
    awaitingReviewRuns + blockedTotal + proposedDecisions + pendingInstructions;

  return {
    awaitingReviewRuns,
    blockedTasks: blockedTaskList.length,
    blockedRuns: blockedRunList.length,
    blockedTotal,
    proposedDecisions,
    pendingInstructions,
    failedInstructions,
    totalAttention,
  };
}
