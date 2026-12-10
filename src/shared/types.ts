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

export const CardTypeSchema = z.enum(["idea", "note", "task"]);
export type CardType = z.infer<typeof CardTypeSchema>;

export const IdeaStatusSchema = z.enum([
  "inbox",
  "exploring",
  "planned",
  "converted",
  "archived",
]);
export type IdeaStatus = z.infer<typeof IdeaStatusSchema>;

export const NoteStatusSchema = z.enum(["active", "archived"]);
export type NoteStatus = z.infer<typeof NoteStatusSchema>;

export const TaskStatusSchema = z.enum([
  "todo",
  "preparing",
  "in_progress",
  "review",
  "done",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const BoardStatusSchema = z.enum(["active", "archived"]);
export type BoardStatus = z.infer<typeof BoardStatusSchema>;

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

export const ColumnRoleSchema = z.enum(["backlog", "active", "review", "done"]);
export type ColumnRole = z.infer<typeof ColumnRoleSchema>;

export const BoardPresetSchema = z.enum(["simple", "advanced"]);
export type BoardPreset = z.infer<typeof BoardPresetSchema>;

export const ColumnSchema = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(60),
  role: ColumnRoleSchema.optional(),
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

export const CardV1Schema = z.object({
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
export type CardV1 = z.infer<typeof CardV1Schema>;

export const GitCommitLinkSchema = z.object({
  sha: z.string().trim().min(7).max(64),
  shortSha: z.string().trim().min(4).max(16),
  subject: z.string().trim().min(1).max(300),
  author: z.string().trim().max(120).default(""),
  committedAt: z.string().datetime({ offset: true }),
  branch: z.string().trim().max(200).nullable().default(null),
});
export type GitCommitLink = z.infer<typeof GitCommitLinkSchema>;

export const GitModifiedFileSchema = z.object({
  path: z.string().trim().min(1).max(500),
  status: z.string().trim().min(1).max(16),
});
export type GitModifiedFile = z.infer<typeof GitModifiedFileSchema>;

export const GitWorkspaceStatusSchema = z.object({
  available: z.boolean(),
  workspacePath: z.string().nullable(),
  branch: z.string().nullable().default(null),
  headSha: z.string().nullable().default(null),
  isDirty: z.boolean().default(false),
  ahead: z.number().int().min(0).default(0),
  behind: z.number().int().min(0).default(0),
  modifiedFiles: z.array(GitModifiedFileSchema).default([]),
  recentCommits: z.array(GitCommitLinkSchema).default([]),
  error: z.string().nullable().default(null),
});
export type GitWorkspaceStatus = z.infer<typeof GitWorkspaceStatusSchema>;

export const MAX_CARD_TAGS = 20;
export const MAX_CARD_TAG_LENGTH = 40;
export const MAX_CARD_LINKED_FILES = 30;
export const MAX_LINKED_FILE_PATH_LENGTH = 500;
export const MAX_AGENT_RUN_SUMMARY = 5000;
export const MAX_AGENT_RUN_ERROR = 5000;
export const MAX_AGENT_RUNS = 500;
export const MAX_ACTION_HISTORY = 200;
export const MAX_MESSAGES = 1000;
export const MAX_PENDING_INSTRUCTIONS = 500;
export const MAX_ACTIVITY_EVENTS = 1000;
export const MAX_CARD_COMMITS = 50;
export const MAX_RUN_BRANCH_LENGTH = 200;
export const MAX_RUN_SHA_LENGTH = 64;
export const MAX_RUN_TOUCHED_FILES = 100;

export const EntityIdSchema = z.string().trim().min(1).max(64);
export const CardTagSchema = z.string().trim().min(1).max(MAX_CARD_TAG_LENGTH);
export const CardLinkedFileSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_LINKED_FILE_PATH_LENGTH);
export const GitBranchSchema = z.string().trim().max(MAX_RUN_BRANCH_LENGTH);
export const GitCommitShaSchema = z.string().trim().max(MAX_RUN_SHA_LENGTH);
export const ActorNameSchema = z.string().trim().min(1).max(100);

export const CardSchema = z.object({
  id: z.string().trim().min(1).max(64),
  type: CardTypeSchema.default("task"),
  columnId: z.string().trim().min(1).max(64).default("backlog"),
  order: z.number().int().min(0).default(0),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000).default(""),
  priority: CardPrioritySchema.default("medium"),
  tags: z.array(CardTagSchema).max(MAX_CARD_TAGS).default([]),
  category: z.string().trim().max(60).nullable().default(null),
  linkedCardIds: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
  linkedFiles: z
    .array(CardLinkedFileSchema)
    .max(MAX_CARD_LINKED_FILES)
    .default([]),
  checklist: z.array(ChecklistItemSchema).max(50).default([]),
  notes: z.string().max(10000).default(""),
  // Idea-specific fields
  ideaStatus: IdeaStatusSchema.default("inbox"),
  explorationNotes: z.string().max(10000).default(""),
  // Note-specific fields
  noteStatus: NoteStatusSchema.default("active"),
  pinned: z.boolean().default(false),
  favorite: z.boolean().default(false),
  // Task-specific fields
  taskStatus: TaskStatusSchema.default("todo"),
  blocked: z.boolean().default(false),
  blockerReason: z.string().max(1000).nullable().default(null),
  dueDate: z.string().datetime().nullable().default(null),
  acceptanceCriteria: z.string().max(5000).default(""),
  assignee: z.string().trim().max(100).nullable().default(null),
  gitBranch: GitBranchSchema.nullable().default(null),
  gitCommits: z.array(GitCommitLinkSchema).max(MAX_CARD_COMMITS).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  archivedAt: z.string().datetime().nullable().default(null),
});
export type Card = z.infer<typeof CardSchema>;
export const ProjectCardSchema = CardSchema;
export type ProjectCard = Card;

export const MessageAuthorTypeSchema = z.enum(["user", "agent", "system"]);
export type MessageAuthorType = z.infer<typeof MessageAuthorTypeSchema>;

export const PrimitiveMetadataSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
export type PrimitiveMetadata = z.infer<typeof PrimitiveMetadataSchema>;

export const MessageSchema = z.object({
  id: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  cardId: z.string().trim().min(1).nullable().default(null),
  conversationId: z.string().trim().min(1),
  authorType: MessageAuthorTypeSchema,
  content: z.string().trim().min(1).max(20000),
  metadata: PrimitiveMetadataSchema.optional(),
  createdAt: z.string().datetime(),
});
export type Message = z.infer<typeof MessageSchema>;

export const PendingInstructionStatusSchema = z.enum([
  "queued",
  "sending",
  "delivered",
  "delivery_unknown",
  "acknowledged",
  "failed",
]);
export type PendingInstructionStatus = z.infer<
  typeof PendingInstructionStatusSchema
>;

export const PendingInstructionSchema = z.object({
  id: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  taskId: z.string().trim().min(1).nullable().default(null),
  conversationId: z.string().trim().min(1).nullable().default(null),
  content: z.string().trim().min(1).max(20000),
  status: PendingInstructionStatusSchema.default("queued"),
  createdAt: z.string().datetime(),
  deliveredAt: z.string().datetime().nullable().default(null),
  acknowledgedAt: z.string().datetime().nullable().default(null),
  retryCount: z.number().int().min(0).default(0),
  lastAttemptAt: z.string().datetime().nullable().default(null),
  nextRetryAt: z.string().datetime().nullable().default(null),
  error: z.string().max(2000).nullable().default(null),
});
export type PendingInstruction = z.infer<typeof PendingInstructionSchema>;

export const KnowledgeCategorySchema = z.enum([
  "goals",
  "requirements",
  "constraints",
  "architecture",
  "conventions",
]);
export type KnowledgeCategory = z.infer<typeof KnowledgeCategorySchema>;

export const DecisionStatusSchema = z.enum([
  "proposed",
  "approved",
  "rejected",
  "superseded",
]);
export type DecisionStatus = z.infer<typeof DecisionStatusSchema>;

export const DecisionSchema = z.object({
  id: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).default(""),
  rationale: z.string().max(5000).default(""),
  category: KnowledgeCategorySchema.nullable().default(null),
  status: DecisionStatusSchema.default("proposed"),
  proposedBy: z.string().trim().min(1).max(100),
  approvedBy: z.string().trim().max(100).nullable().default(null),
  supersededById: z.string().trim().nullable().default(null),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Decision = z.infer<typeof DecisionSchema>;

export const AgentRunStatusSchema = z.enum([
  "queued",
  "running",
  "awaiting_review",
  "approved",
  "failed",
  "blocked",
]);
export type AgentRunStatus = z.infer<typeof AgentRunStatusSchema>;

export const AgentRunSchema = z.object({
  id: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  taskId: z.string().trim().min(1),
  agentSessionId: z.string().trim().max(120).nullable().default(null),
  status: AgentRunStatusSchema.default("queued"),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable().default(null),
  summary: z.string().max(MAX_AGENT_RUN_SUMMARY).default(""),
  result: z.string().max(10000).nullable().default(null),
  error: z.string().max(MAX_AGENT_RUN_ERROR).nullable().default(null),
  blockerReason: z.string().max(2000).nullable().default(null),
  touchedFiles: z
    .array(CardLinkedFileSchema)
    .max(MAX_RUN_TOUCHED_FILES)
    .default([]),
  gitBranch: GitBranchSchema.nullable().default(null),
  gitCommitSha: GitCommitShaSchema.nullable().default(null),
  conversationId: z.string().trim().nullable().default(null),
});
export type AgentRun = z.infer<typeof AgentRunSchema>;

export const ActivityEventTypeSchema = z.enum([
  "ProjectCreated",
  "CardCreated",
  "CardUpdated",
  "CardGitLinked",
  "CardArchived",
  "CardConverted",
  "TaskMoved",
  "MessageAdded",
  "DecisionProposed",
  "DecisionApproved",
  "DecisionRejected",
  "AgentRunStarted",
  "AgentRunCompleted",
  "AgentRunFailed",
  "AgentRunBlocked",
  "AgentRunApproved",
  "InstructionQueued",
  "InstructionSending",
  "InstructionDelivered",
  "InstructionDeliveryUnknown",
  "InstructionAcknowledged",
  "InstructionFailed",
]);
export type ActivityEventType = z.infer<typeof ActivityEventTypeSchema>;

export const ActivityEventSchema = z.object({
  id: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  cardId: z.string().trim().nullable().default(null),
  eventType: ActivityEventTypeSchema,
  actor: z.string().trim().min(1).max(100),
  payload: PrimitiveMetadataSchema.default({}),
  createdAt: z.string().datetime(),
});
export type ActivityEvent = z.infer<typeof ActivityEventSchema>;

export const BoardV1Schema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).default(""),
  workspacePath: z.string().trim().max(500).nullable().default(null),
  keyPrefix: z.string().trim().min(1).max(8).default("KBG"),
  nextCardNumber: z.number().int().min(1).default(1),
  columns: z.array(ColumnSchema).min(1),
  cards: z.array(CardV1Schema),
  actionHistory: z.array(ActionRunSchema).max(MAX_ACTION_HISTORY).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type BoardV1 = z.infer<typeof BoardV1Schema>;

export const KanbanStoreV1Schema = z.object({
  version: z.literal(1),
  activeBoardId: z.string().trim().min(1),
  boards: z.array(BoardV1Schema).min(1),
});
export type KanbanStoreV1Data = z.infer<typeof KanbanStoreV1Schema>;

export const BoardSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).default(""),
  status: BoardStatusSchema.default("active"),
  workspacePath: z.string().trim().max(500).nullable().default(null),
  keyPrefix: z.string().trim().min(1).max(8).default("KBG"),
  nextCardNumber: z.number().int().min(1).default(1),
  columns: z.array(ColumnSchema).min(1),
  cards: z.array(CardSchema),
  actionHistory: z.array(ActionRunSchema).max(MAX_ACTION_HISTORY).default([]),
  messages: z.array(MessageSchema).max(MAX_MESSAGES).default([]),
  pendingInstructions: z
    .array(PendingInstructionSchema)
    .max(MAX_PENDING_INSTRUCTIONS)
    .default([]),
  decisions: z.array(DecisionSchema).default([]),
  agentRuns: z.array(AgentRunSchema).max(MAX_AGENT_RUNS).default([]),
  activityEvents: z
    .array(ActivityEventSchema)
    .max(MAX_ACTIVITY_EVENTS)
    .default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Board = z.infer<typeof BoardSchema>;

export const KanbanStoreSchema = z.object({
  version: z.literal(2),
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

export const PickWorkspaceResultSchema = z.object({
  path: z.string().nullable(),
  cancelled: z.boolean(),
});
export type PickWorkspaceResult = z.infer<typeof PickWorkspaceResultSchema>;
