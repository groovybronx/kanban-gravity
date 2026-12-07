import { z } from "zod";

export const StageColorSchema = z.enum([
  "slate",
  "blue",
  "teal",
  "amber",
  "violet",
  "cyan",
  "emerald",
]);
export type StageColor = z.infer<typeof StageColorSchema>;

export const CardPrioritySchema = z.enum(["low", "medium", "high", "critical"]);
export type CardPriority = z.infer<typeof CardPrioritySchema>;

export const AgentTargetSchema = z.enum(["current", "new", "context_only"]);
export type AgentTarget = z.infer<typeof AgentTargetSchema>;

export const AgentPromptActionSchema = z.object({
  kind: z.literal("agent_prompt"),
  label: z.string().trim().min(1).max(60),
  promptTemplate: z.string().trim().min(1).max(4000),
  target: AgentTargetSchema.default("current"),
});
export type AgentPromptAction = z.infer<typeof AgentPromptActionSchema>;

export const ShellCommandActionSchema = z.object({
  kind: z.literal("shell_command"),
  label: z.string().trim().min(1).max(60),
  command: z.string().trim().min(1).max(1000),
  timeoutMs: z.number().int().min(1_000).max(300_000).default(60_000),
});
export type ShellCommandAction = z.infer<typeof ShellCommandActionSchema>;

export const ColumnActionSchema = z.discriminatedUnion("kind", [
  AgentPromptActionSchema,
  ShellCommandActionSchema,
]);
export type ColumnAction = z.infer<typeof ColumnActionSchema>;

export const ColumnSchema = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(60),
  color: StageColorSchema,
  order: z.number().int().min(0),
  wipLimit: z.number().int().min(1).max(99).nullable().default(null),
  action: ColumnActionSchema.nullable().default(null),
});
export type Column = z.infer<typeof ColumnSchema>;

export const ChecklistItemSchema = z.object({
  id: z.string().trim().min(1),
  text: z.string().trim().min(1).max(300),
  done: z.boolean(),
});
export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;

export const ActionRunStatusSchema = z.enum([
  "dispatched",
  "success",
  "failed",
]);
export type ActionRunStatus = z.infer<typeof ActionRunStatusSchema>;

export const ActionRunSchema = z.object({
  id: z.string().trim().min(1),
  cardId: z.string().trim().min(1),
  columnId: z.string().trim().min(1),
  columnTitle: z.string().trim().min(1),
  actionKind: z.enum(["agent_prompt", "shell_command"]),
  actionLabel: z.string().trim().min(1),
  status: ActionRunStatusSchema,
  summary: z.string().trim().min(1),
  output: z.string().default(""),
  exitCode: z.number().int().nullable().default(null),
  conversationId: z.string().nullable().default(null),
  executedAt: z.string().datetime(),
});
export type ActionRun = z.infer<typeof ActionRunSchema>;

export const CardSchema = z.object({
  id: z.string().trim().min(1).max(64),
  columnId: z.string().trim().min(1).max(64),
  order: z.number().int().min(0),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).default(""),
  priority: CardPrioritySchema.default("medium"),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  linkedFiles: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  checklist: z.array(ChecklistItemSchema).max(50).default([]),
  notes: z.string().max(10000).default(""),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Card = z.infer<typeof CardSchema>;

export const BoardSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).default(""),
  workspacePath: z.string().trim().max(500).nullable().default(null),
  keyPrefix: z.string().trim().min(1).max(8).default("KBG"),
  nextCardNumber: z.number().int().min(1).default(1),
  columns: z.array(ColumnSchema).min(1),
  cards: z.array(CardSchema),
  actionHistory: z.array(ActionRunSchema).max(200).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Board = z.infer<typeof BoardSchema>;

export const KanbanStoreSchema = z.object({
  version: z.literal(1),
  activeBoardId: z.string().trim().min(1),
  boards: z.array(BoardSchema).min(1),
});
export type KanbanStoreData = z.infer<typeof KanbanStoreSchema>;

export const BoardSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  workspacePath: z.string().nullable(),
  columnCount: z.number().int(),
  cardCount: z.number().int(),
  updatedAt: z.string(),
});
export type BoardSummary = z.infer<typeof BoardSummarySchema>;

export const KanbanViewPayloadSchema = z.object({
  activeBoardId: z.string(),
  boards: z.array(BoardSummarySchema),
  board: BoardSchema,
});
export type KanbanViewPayload = z.infer<typeof KanbanViewPayloadSchema>;

export const ShellActionResultSchema = z.object({
  run: ActionRunSchema,
  board: BoardSchema,
});
export type ShellActionResult = z.infer<typeof ShellActionResultSchema>;
