import { AGENT_RUN_STATUS_SEMANTICS } from "./agentRunState.js";
import type { AgentRun, Board, Card, PendingInstruction } from "./types.js";

/** Return whether an agent run is still active (non-terminal). */
export function isActiveAgentRun(
  run: Pick<AgentRun, "status">,
  options: { includeBlocked?: boolean } = {},
): boolean {
  const { includeBlocked = true } = options;
  if (!includeBlocked && run.status === "blocked") {
    return false;
  }
  return AGENT_RUN_STATUS_SEMANTICS[run.status].active;
}

/** Return whether an instruction is still pending delivery or acknowledgement. */
export function isPendingInstruction(
  instruction: Pick<PendingInstruction, "status">,
  options: {
    includeDelivered?: boolean;
    includeFailed?: boolean;
    includeSending?: boolean;
    includeDeliveryUnknown?: boolean;
  } = {},
): boolean {
  const {
    includeDelivered = true,
    includeFailed = true,
    includeSending = true,
    includeDeliveryUnknown = true,
  } = options;
  if (instruction.status === "queued") {
    return true;
  }
  if (includeSending && instruction.status === "sending") {
    return true;
  }
  if (includeDelivered && instruction.status === "delivered") {
    return true;
  }
  if (includeDeliveryUnknown && instruction.status === "delivery_unknown") {
    return true;
  }
  return includeFailed && instruction.status === "failed";
}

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

/** Return whether a card is an active (non-archived) task card. */
export function isActiveTask(card: Pick<Card, "type" | "archivedAt">): boolean {
  return card.type === "task" && card.archivedAt === null;
}

/**
 * Return active (non-archived) task cards on a board, optionally filtered to a column.
 */
export function getActiveTasks(
  board: Pick<Board, "cards">,
  columnId?: string,
): Card[] {
  return board.cards.filter(
    (card) =>
      isActiveTask(card) &&
      (columnId === undefined || card.columnId === columnId),
  );
}

/**
 * Return active (non-archived) task cards that are currently marked blocked.
 */
export function getActiveBlockedTasks(board: Board): Card[] {
  return board.cards.filter((card) => isActiveTask(card) && card.blocked);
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

  const pendingInstructions = board.pendingInstructions.filter((ins) =>
    isPendingInstruction(ins, { includeDelivered: false, includeFailed: true }),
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
