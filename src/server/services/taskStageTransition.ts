import { inferTaskStatusFromColumnId } from "../../shared/defaults.js";
import type { Board, Card, Column, TaskStatus } from "../../shared/types.js";
import crypto from "node:crypto";

export interface StageTransitionResult {
  moved: boolean;
  fromColumnId: string;
  toColumnId: string;
  toColumnTitle?: string;
  taskStatus: TaskStatus;
  skippedReason?:
    | "missing_column"
    | "already_at_or_beyond_target"
    | "opted_out"
    | "run_failed"
    | "concurrent_active_run";
  wipWarning?: string;
}

function normalizeColumnCardOrders(cards: Card[], columnId: string): void {
  const columnCards = cards
    .filter((card) => card.columnId === columnId)
    .sort((a, b) => a.order - b.order);
  columnCards.forEach((card, index) => {
    card.order = index;
  });
}

/**
 * Move a task card to `targetColumn` inside an active store mutation transaction,
 * updating order, `taskStatus`, `TaskMoved` activity, and checking WIP limits.
 */
export function moveTaskCardInBoard(
  board: Board,
  card: Card,
  targetColumn: Column,
  options?: {
    targetOrder?: number;
    actor?: string;
    now?: string;
  },
): {
  moved: boolean;
  fromColumnId: string;
  toColumnId: string;
  taskStatus: TaskStatus;
  wipWarning?: string;
} {
  const now = options?.now ?? new Date().toISOString();
  const actor = options?.actor ?? "user";
  const previousColumnId = card.columnId;

  const destinationCards = board.cards
    .filter((c) => c.columnId === targetColumn.id && c.id !== card.id)
    .sort((a, b) => a.order - b.order);

  const clampedIndex =
    options?.targetOrder !== undefined
      ? Math.max(0, Math.min(options.targetOrder, destinationCards.length))
      : destinationCards.length;

  card.columnId = targetColumn.id;
  destinationCards.splice(clampedIndex, 0, card);
  destinationCards.forEach((item, idx) => {
    item.order = idx;
  });

  const moved = previousColumnId !== targetColumn.id;
  if (moved) {
    normalizeColumnCardOrders(board.cards, previousColumnId);
    card.taskStatus = inferTaskStatusFromColumnId(targetColumn.id);
    board.activityEvents.unshift({
      id: `evt-${crypto.randomBytes(6).toString("hex")}`,
      projectId: board.id,
      cardId: card.id,
      eventType: "TaskMoved",
      actor,
      payload: {
        fromColumnId: previousColumnId,
        toColumnId: targetColumn.id,
        taskStatus: card.taskStatus,
      },
      createdAt: now,
    });
    if (board.activityEvents.length > 1000) {
      board.activityEvents.length = 1000;
    }
  }

  let wipWarning: string | undefined;
  if (moved && targetColumn.wipLimit !== null) {
    const activeCount = destinationCards.filter(
      (c) => c.type === "task" && c.archivedAt === null,
    ).length;
    if (activeCount > targetColumn.wipLimit) {
      wipWarning = `Column "${targetColumn.title}" has exceeded its WIP limit (${activeCount}/${targetColumn.wipLimit}).`;
    }
  }

  card.updatedAt = now;
  board.updatedAt = now;

  return {
    moved,
    fromColumnId: previousColumnId,
    toColumnId: targetColumn.id,
    taskStatus: card.taskStatus,
    wipWarning,
  };
}

/**
 * Safely advance a task card to `targetColumnId` if the column exists and is
 * strictly ahead of the card's current column in pipeline order.
 * Never auto-targets `complete`/`done`.
 */
export function advanceTaskStageInBoard(
  board: Board,
  card: Card,
  targetColumnId: string,
  options: {
    actor: string;
    now: string;
  },
): StageTransitionResult {
  const normalizedTarget = targetColumnId.trim().toLowerCase();
  if (normalizedTarget === "complete" || normalizedTarget === "done") {
    return {
      moved: false,
      fromColumnId: card.columnId,
      toColumnId: card.columnId,
      taskStatus: card.taskStatus,
      skippedReason: "opted_out",
    };
  }

  const targetColumn = board.columns.find((col) => col.id === targetColumnId);
  if (!targetColumn) {
    return {
      moved: false,
      fromColumnId: card.columnId,
      toColumnId: card.columnId,
      taskStatus: card.taskStatus,
      skippedReason: "missing_column",
    };
  }

  const currentColumn = board.columns.find((col) => col.id === card.columnId);
  if (currentColumn && targetColumn.order <= currentColumn.order) {
    return {
      moved: false,
      fromColumnId: card.columnId,
      toColumnId: card.columnId,
      toColumnTitle: targetColumn.title,
      taskStatus: card.taskStatus,
      skippedReason: "already_at_or_beyond_target",
    };
  }

  const res = moveTaskCardInBoard(board, card, targetColumn, {
    actor: options.actor,
    now: options.now,
  });

  return {
    moved: res.moved,
    fromColumnId: res.fromColumnId,
    toColumnId: res.toColumnId,
    toColumnTitle: targetColumn.title,
    taskStatus: res.taskStatus,
    wipWarning: res.wipWarning,
  };
}
