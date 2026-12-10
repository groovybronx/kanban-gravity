import {
  DONE_COLUMN_TOKENS,
  inferColumnRole,
  inferTaskStatusFromColumn,
  normalizeCardOrders,
  normalizeRoleToken,
  STAGE_COLUMN_ALIASES,
  sortColumns,
} from "../../shared/defaults.js";
import { isActiveTask } from "../../shared/notifications.js";
import type {
  Board,
  Card,
  Column,
  ColumnRole,
  TaskStatus,
} from "../../shared/types.js";
import { ActivityService } from "./ActivityService.js";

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
    | "task_blocked"
    | "run_failed"
    | "concurrent_active_run";
  wipWarning?: string;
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
    normalizeCardOrders(board.cards, previousColumnId);
    card.taskStatus = inferTaskStatusFromColumn(targetColumn);
    ActivityService.appendEvent(
      board,
      {
        cardId: card.id,
        eventType: "TaskMoved",
        actor,
        payload: {
          fromColumnId: previousColumnId,
          toColumnId: targetColumn.id,
          taskStatus: card.taskStatus,
        },
      },
      now,
    );
  }

  let wipWarning: string | undefined;
  if (moved && targetColumn.wipLimit !== null) {
    const activeCount = destinationCards.filter(isActiveTask).length;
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

const STAGE_TARGET_ROLES: Record<string, ColumnRole> = {
  develop: "active",
  test: "review",
};

function isTerminalColumn(col: Column): boolean {
  return inferColumnRole(col) === "done";
}

function findColumnByIdAliasOrToken(
  columns: Column[],
  targetColumnId: string,
  normalizedTarget: string,
): Column | undefined {
  const exact = columns.find((col) => col.id === targetColumnId);
  if (exact) {
    return exact;
  }

  const aliases = STAGE_COLUMN_ALIASES[normalizedTarget];
  if (aliases) {
    const byAlias =
      columns.find((col) => aliases.includes(normalizeRoleToken(col.id))) ??
      columns.find((col) => aliases.includes(normalizeRoleToken(col.title)));
    if (byAlias) {
      return byAlias;
    }
  }

  return columns.find(
    (col) =>
      normalizeRoleToken(col.id) === normalizedTarget ||
      normalizeRoleToken(col.title) === normalizedTarget,
  );
}

/**
 * Resolve a target column while treating explicit `Column.role` as the source of truth:
 * columns with `col.role === targetRole` always take precedence over untyped legacy columns,
 * and a column whose explicit `role` contradicts `targetRole` is never selected.
 * Never resolves to `role === "done"`.
 */
function resolveTargetColumn(
  columns: Column[],
  targetColumnId: string,
): Column | undefined {
  const normalizedTarget = normalizeRoleToken(targetColumnId);
  const targetRole = STAGE_TARGET_ROLES[normalizedTarget];
  const sorted = sortColumns(columns.filter((col) => !isTerminalColumn(col)));

  if (targetRole) {
    const explicitMatches = sorted.filter((col) => col.role === targetRole);
    if (explicitMatches.length > 0) {
      return (
        findColumnByIdAliasOrToken(
          explicitMatches,
          targetColumnId,
          normalizedTarget,
        ) ??
        explicitMatches.find(
          (col) =>
            targetRole !== "active" ||
            (normalizeRoleToken(col.id) !== "plan" &&
              normalizeRoleToken(col.title) !== "plan"),
        )
      );
    }

    const untyped = sorted.filter((col) => !col.role);
    return (
      findColumnByIdAliasOrToken(untyped, targetColumnId, normalizedTarget) ??
      untyped.find(
        (col) =>
          inferColumnRole(col) === targetRole &&
          (targetRole !== "active" ||
            (normalizeRoleToken(col.id) !== "plan" &&
              normalizeRoleToken(col.title) !== "plan")),
      )
    );
  }

  return findColumnByIdAliasOrToken(sorted, targetColumnId, normalizedTarget);
}

/**
 * Return the immediate next column after `currentColumnId` sorted by `order`.
 */
export function getNextSequentialColumn(
  columns: Column[],
  currentColumnId: string,
): Column | undefined {
  const sorted = sortColumns(columns);
  const currentIndex = sorted.findIndex((col) => col.id === currentColumnId);
  if (currentIndex === -1 || currentIndex + 1 >= sorted.length) {
    return undefined;
  }
  return sorted[currentIndex + 1];
}

export function noTransitionResult(
  card: Pick<Card, "columnId" | "taskStatus">,
  skippedReason: StageTransitionResult["skippedReason"],
  toColumnTitle?: string,
): StageTransitionResult {
  return {
    moved: false,
    fromColumnId: card.columnId,
    toColumnId: card.columnId,
    ...(toColumnTitle !== undefined ? { toColumnTitle } : {}),
    taskStatus: card.taskStatus,
    skippedReason,
  };
}

/**
 * Advance a task card by exactly one step along `column.order`.
 * Never skips intermediate stages and never enters a `done` column unless
 * `options.allowDone` is explicitly `true` (e.g. human approval).
 */
export function advanceTaskToNextStageInBoard(
  board: Board,
  card: Card,
  options: {
    actor: string;
    now: string;
    allowDone?: boolean;
  },
): StageTransitionResult {
  if (card.blocked) {
    return noTransitionResult(card, "task_blocked");
  }

  const nextColumn = getNextSequentialColumn(board.columns, card.columnId);
  if (!nextColumn) {
    return noTransitionResult(card, "missing_column");
  }

  if (isTerminalColumn(nextColumn) && !options.allowDone) {
    return noTransitionResult(card, "opted_out", nextColumn.title);
  }

  const res = moveTaskCardInBoard(board, card, nextColumn, {
    actor: options.actor,
    now: options.now,
  });

  return {
    moved: res.moved,
    fromColumnId: res.fromColumnId,
    toColumnId: res.toColumnId,
    toColumnTitle: nextColumn.title,
    taskStatus: res.taskStatus,
    wipWarning: res.wipWarning,
  };
}

/**
 * Safely advance a task card to `targetColumnId` if the column exists, the card
 * is not blocked, and the target is strictly ahead in pipeline order.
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
  const normalizedTarget = normalizeRoleToken(targetColumnId);
  if (DONE_COLUMN_TOKENS.includes(normalizedTarget)) {
    return noTransitionResult(card, "opted_out");
  }

  if (card.blocked) {
    return noTransitionResult(card, "task_blocked");
  }

  const targetColumn = resolveTargetColumn(board.columns, targetColumnId);
  if (!targetColumn) {
    return noTransitionResult(card, "missing_column");
  }

  const currentColumn = board.columns.find((col) => col.id === card.columnId);
  if (currentColumn && targetColumn.order <= currentColumn.order) {
    return noTransitionResult(
      card,
      "already_at_or_beyond_target",
      targetColumn.title,
    );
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
