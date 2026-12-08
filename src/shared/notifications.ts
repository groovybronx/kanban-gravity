import type { Board } from "./types.js";

export interface NotificationCounts {
  awaitingReviewRuns: number;
  blockedTasks: number;
  blockedRuns: number;
  proposedDecisions: number;
  pendingInstructions: number;
  failedInstructions: number;
  totalAttention: number;
}

/**
 * Compute in-app notification badge counts for items requiring human attention.
 */
export function computeNotificationCounts(board: Board): NotificationCounts {
  const awaitingReviewRuns = board.agentRuns.filter(
    (run) => run.status === "awaiting_review",
  ).length;

  const blockedTasks = board.cards.filter(
    (card) => !card.archivedAt && card.type === "task" && card.blocked,
  ).length;

  const blockedRuns = board.agentRuns.filter(
    (run) => run.status === "blocked",
  ).length;

  const proposedDecisions = board.decisions.filter(
    (decision) => decision.status === "proposed",
  ).length;

  const failedInstructions = board.pendingInstructions.filter(
    (ins) => ins.status === "failed",
  ).length;

  const pendingInstructions = board.pendingInstructions.filter(
    (ins) => ins.status === "queued" || ins.status === "failed",
  ).length;

  const totalAttention =
    awaitingReviewRuns +
    blockedTasks +
    blockedRuns +
    proposedDecisions +
    pendingInstructions;

  return {
    awaitingReviewRuns,
    blockedTasks,
    blockedRuns,
    proposedDecisions,
    pendingInstructions,
    failedInstructions,
    totalAttention,
  };
}
