import type { Board, Card, Column } from "./types.js";

export interface PromptTemplateContext {
  board: Pick<Board, "id" | "name" | "description" | "workspacePath">;
  column: Pick<Column, "id" | "title">;
  card: Pick<
    Card,
    | "id"
    | "title"
    | "description"
    | "priority"
    | "tags"
    | "notes"
    | "linkedFiles"
    | "checklist"
  >;
  runId?: string | null;
}

const PLACEHOLDER_PATTERN = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

export function renderActionTemplate(
  template: string,
  context: PromptTemplateContext,
): string {
  const checklistText =
    context.card.checklist.length > 0
      ? context.card.checklist
          .map((item) => `- [${item.done ? "x" : " "}] ${item.text}`)
          .join("\n")
      : "(no checklist items)";

  const values: Record<string, string> = {
    "card.id": context.card.id,
    "card.title": context.card.title,
    "card.description": context.card.description.trim() || "(no description)",
    "card.priority": context.card.priority,
    "card.tags":
      context.card.tags.length > 0 ? context.card.tags.join(", ") : "(none)",
    "card.notes": context.card.notes.trim() || "(no notes)",
    "card.linkedFiles":
      context.card.linkedFiles.length > 0
        ? context.card.linkedFiles.join(", ")
        : "(no linked files)",
    "card.checklist": checklistText,
    "column.id": context.column.id,
    "column.title": context.column.title,
    "board.id": context.board.id,
    "board.name": context.board.name,
    "board.description":
      context.board.description.trim() || "(no board description)",
    "board.workspacePath":
      context.board.workspacePath ?? "(not linked to a workspace)",
    runId: context.runId?.trim() || "(none)",
  };

  return template.replace(PLACEHOLDER_PATTERN, (match, key: string) => {
    const resolved = values[key];
    return resolved !== undefined ? resolved : match;
  });
}

export function formatCardId(prefix: string, num: number): string {
  const padded = String(num).padStart(2, "0");
  return `${prefix.toUpperCase()}-${padded}`;
}
