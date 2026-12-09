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

/** Trim each string in `items` and drop empty entries. */
export function normalizeStringList(items: readonly string[]): string[] {
  return items.map((item) => item.trim()).filter(Boolean);
}

/** Split a comma-separated tag input into trimmed, non-empty tags. */
export function parseTagInput(raw: string): string[] {
  return normalizeStringList(raw.split(","));
}

/** Canonical normalized tokens for terminal "done" columns. */
export const DONE_COLUMN_TOKENS: readonly string[] = [
  "complete",
  "done",
  "finished",
  "closed",
];

/** Canonical normalized column aliases for automated workflow stages. */
export const STAGE_COLUMN_ALIASES: Record<string, readonly string[]> = {
  develop: [
    "develop",
    "in-progress",
    "doing",
    "dev",
    "development",
    "implement",
    "implementation",
  ],
  test: [
    "test",
    "qa",
    "review",
    "testing",
    "verify",
    "verification",
    "code-review",
  ],
};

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
  const developAliases = STAGE_COLUMN_ALIASES.develop ?? [];
  const testAliases = STAGE_COLUMN_ALIASES.test ?? [];
  for (const token of tokens) {
    if (DONE_COLUMN_TOKENS.includes(token)) {
      return "done";
    }
    if (token === "uat" || token === "deploy" || testAliases.includes(token)) {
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
      developAliases.includes(token)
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
