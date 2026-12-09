import type { Card, Column, ColumnRole, TaskStatus } from "./types.js";

/** Re-index card `order` fields sequentially (`0..n-1`) within a column. */
export function normalizeCardOrders(cards: Card[], columnId: string): void {
  const columnCards = cards
    .filter((card) => card.columnId === columnId)
    .sort((a, b) => a.order - b.order);
  columnCards.forEach((card, index) => {
    card.order = index;
  });
}

/** Normalize a column id or title into a lowercase hyphenated token. */
export function normalizeRoleToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

/** Return columns sorted by ascending order without mutating the input array. */
export function sortColumns<T extends Pick<Column, "order">>(
  columns: readonly T[],
): T[] {
  return [...columns].sort((a, b) => a.order - b.order);
}

/**
 * Infer a semantic ColumnRole from an existing column's id/title when an
 * explicit `role` is not yet set (backward compatibility for legacy boards).
 */
export function inferColumnRole(
  column: Pick<Column, "id" | "title"> & { role?: ColumnRole },
): ColumnRole {
  if (column.role) {
    return column.role;
  }
  const tokens = [
    normalizeRoleToken(column.id),
    normalizeRoleToken(column.title),
  ];
  for (const token of tokens) {
    if (
      token === "complete" ||
      token === "done" ||
      token === "finished" ||
      token === "closed"
    ) {
      return "done";
    }
    if (
      token === "uat" ||
      token === "test" ||
      token === "testing" ||
      token === "qa" ||
      token === "deploy" ||
      token === "review" ||
      token === "verify" ||
      token === "verification" ||
      token === "code-review"
    ) {
      return "review";
    }
    if (
      token === "backlog" ||
      token === "inbox" ||
      token === "todo" ||
      token === "to-do" ||
      token === "icebox"
    ) {
      return "backlog";
    }
    if (
      token === "plan" ||
      token === "preparing" ||
      token === "develop" ||
      token === "in-progress" ||
      token === "doing" ||
      token === "dev" ||
      token === "development" ||
      token === "implement" ||
      token === "implementation"
    ) {
      return "active";
    }
  }
  return "active";
}

export function inferTaskStatusFromColumn(
  column: Pick<Column, "id" | "title"> & { role?: ColumnRole },
): TaskStatus {
  const role = inferColumnRole(column);
  if (role === "done") {
    return "done";
  }
  if (role === "review") {
    return "review";
  }
  if (role === "backlog") {
    return "todo";
  }
  const idToken = normalizeRoleToken(column.id);
  const titleToken = normalizeRoleToken(column.title);
  if (
    idToken === "plan" ||
    idToken === "preparing" ||
    titleToken === "plan" ||
    titleToken === "preparing"
  ) {
    return "preparing";
  }
  return "in_progress";
}

export function inferTaskStatusFromColumnId(columnId: string): TaskStatus {
  return inferTaskStatusFromColumn({ id: columnId, title: columnId });
}
