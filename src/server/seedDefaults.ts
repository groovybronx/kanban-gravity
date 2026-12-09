import type {
  Board,
  BoardPreset,
  BoardSummary,
  Card,
  CardType,
  Column,
  KanbanStoreData,
  KanbanViewPayload,
} from "../shared/types.js";
import {
  inferTaskStatusFromColumnId,
  sortColumns,
} from "../shared/defaults.js";

export function toBoardSummary(board: Board): BoardSummary {
  return {
    id: board.id,
    name: board.name,
    description: board.description,
    workspacePath: board.workspacePath,
    columnCount: board.columns.length,
    cardCount: board.cards.length,
    updatedAt: board.updatedAt,
  };
}

export function normalizeColumnOrders(columns: Column[]): Column[] {
  return sortColumns(columns).map((column, idx) => ({ ...column, order: idx }));
}

export function buildViewPayload(
  data: KanbanStoreData,
  board: Board,
): KanbanViewPayload {
  return {
    activeBoardId: board.id,
    boards: data.boards.map(toBoardSummary),
    board: {
      ...board,
      columns: normalizeColumnOrders(board.columns),
    },
  };
}

export function createSimpleColumns(): Column[] {
  return [
    {
      id: "backlog",
      title: "Backlog",
      role: "backlog",
      color: "slate",
      order: 0,
      wipLimit: null,
      action: {
        kind: "agent_prompt",
        label: "Refine Task",
        target: "current",
        promptTemplate:
          'Refine {{card.id}} — "{{card.title}}" (Run: {{runId}}).\n\nDescription:\n{{card.description}}\n\nCall `project_get_context` for {{card.id}}, clarify scope, acceptance criteria, and edge cases, then update the card via `kanban_update_card`.',
      },
    },
    {
      id: "in_progress",
      title: "In Progress",
      role: "active",
      color: "teal",
      order: 1,
      wipLimit: 3,
      action: {
        kind: "agent_prompt",
        label: "Implement",
        target: "current",
        promptTemplate:
          'Implement {{card.id}} — "{{card.title}}" (Run: {{runId}}).\n\nRequirements:\n{{card.description}}\n\nNotes & linked files:\n{{card.notes}}\n{{card.linkedFiles}}\n\nCall `agent_start_run`, implement cleanly with tests, and finish with `agent_complete_run` (`status: "awaiting_review"`) so the card moves to Review.',
      },
    },
    {
      id: "review",
      title: "Review",
      role: "review",
      color: "amber",
      order: 2,
      wipLimit: 3,
      action: {
        kind: "agent_prompt",
        label: "Verify & Review",
        target: "current",
        promptTemplate:
          'Verify and review {{card.id}} — "{{card.title}}" in {{board.workspacePath}} (Run: {{runId}}). Run typechecks/tests, verify acceptance criteria, and await human approval to move to Done.',
      },
    },
    {
      id: "done",
      title: "Done",
      role: "done",
      color: "emerald",
      order: 3,
      wipLimit: null,
      action: null,
    },
  ];
}

export function createAdvancedColumns(): Column[] {
  return [
    {
      id: "backlog",
      title: "Backlog",
      role: "backlog",
      color: "slate",
      order: 0,
      wipLimit: null,
      action: {
        kind: "agent_prompt",
        label: "Refine Idea",
        target: "current",
        promptTemplate:
          'Refine the Kanban idea {{card.id}} — "{{card.title}}" (Run: {{runId}}).\n\nDescription:\n{{card.description}}\n\nCall `project_get_context` for {{card.id}}, clarify scope, assumptions, edge cases, and concrete acceptance criteria. Once refined, offer to update the card via `kanban_update_card` and move it to Plan.',
      },
    },
    {
      id: "plan",
      title: "Plan",
      role: "active",
      color: "blue",
      order: 1,
      wipLimit: 3,
      action: {
        kind: "agent_prompt",
        label: "Draft Plan",
        target: "current",
        promptTemplate:
          'Draft a structured implementation plan for {{card.id}} — "{{card.title}}" (Board: {{board.name}}, Workspace: {{board.workspacePath}}, Run: {{runId}}).\n\nContext:\n{{card.description}}\n\nNotes:\n{{card.notes}}\n\nBreak down files to touch, risks, and verification steps.\n\nPersist and link the plan:\n1. If a workspace is linked, save the plan to `docs/plans/YYYY-MM-DD_NN-<card-slug>-plan.md` (increment `NN` if a file for today already exists). If no workspace is linked, create a linked note (`kanban_create_card` with `type: "note"` + `card_link`).\n2. Call `card_get` first to read existing `linkedFiles` and `checklist`, then append the plan path to `linkedFiles` via `kanban_update_card` (omit `checklist`, `description`, and `notes` so existing items are never overwritten) and record a summary with `conversation_add_message`.\n\nOnce approved, move the card to Develop (or call `agent_start_run` with `runId` to advance it automatically).',
      },
    },
    {
      id: "develop",
      title: "Develop",
      role: "active",
      color: "teal",
      order: 2,
      wipLimit: 2,
      action: {
        kind: "agent_prompt",
        label: "Implement",
        target: "current",
        promptTemplate:
          'Implement {{card.id}} — "{{card.title}}" (Run: {{runId}}).\n\nRequirements:\n{{card.description}}\n\nNotes & linked files:\n{{card.notes}}\n{{card.linkedFiles}}\n\nAutonomous protocol:\n1. Call `project_get_context` + `instruction_get_pending`.\n2. Call `agent_start_run` (pass `runId` if provided) and `git_link_card` if on a feature branch.\n3. Implement clean, strictly typed code with unit tests; update progress via `agent_update_run` and propose architectural choices via `knowledge_propose_decision` (kept `proposed` for human review).\n4. Complete the run via `agent_complete_run` (`status: "awaiting_review"`) so the card advances to Test.',
      },
    },
    {
      id: "test",
      title: "Test",
      role: "review",
      color: "amber",
      order: 3,
      wipLimit: 3,
      action: {
        kind: "agent_prompt",
        label: "Run & Fix Tests",
        target: "current",
        promptTemplate:
          'Run the test suite and typechecks for {{card.id}} — "{{card.title}}" in {{board.workspacePath}} (Run: {{runId}}). Diagnose and fix any failures, update checklist/touchedFiles via `agent_update_run` / `kanban_update_card`, summarize verification evidence, and move the card to UAT when all checks pass.',
      },
    },
    {
      id: "uat",
      title: "UAT",
      role: "review",
      color: "violet",
      order: 4,
      wipLimit: 2,
      action: {
        kind: "agent_prompt",
        label: "UAT Checklist",
        target: "current",
        promptTemplate:
          'Prepare a User Acceptance Testing (UAT) checklist for {{card.id}} — "{{card.title}}" (Run: {{runId}}). Verify edge cases, UX polish, error handling, and acceptance criteria, then offer to move the card to Deploy.',
      },
    },
    {
      id: "deploy",
      title: "Deploy",
      role: "review",
      color: "cyan",
      order: 5,
      wipLimit: 2,
      action: {
        kind: "agent_prompt",
        label: "Prepare Release",
        target: "current",
        promptTemplate:
          'Prepare deployment/release for {{card.id}} — "{{card.title}}" (Run: {{runId}}). Run final build verification, draft concise release notes or a PR description, and list any rollout checks. Wait for explicit human confirmation before moving to Complete.',
      },
    },
    {
      id: "complete",
      title: "Complete",
      role: "done",
      color: "emerald",
      order: 6,
      wipLimit: null,
      action: {
        kind: "agent_prompt",
        label: "Retro & Handoff",
        target: "current",
        promptTemplate:
          'Summarize the completed work for {{card.id}} — "{{card.title}}" (Run: {{runId}}), capture key lessons learned, acknowledge any remaining instructions (`instruction_acknowledge`), and confirm documentation is synced.',
      },
    },
  ];
}

export function createPresetColumns(
  preset: BoardPreset = "advanced",
): Column[] {
  return preset === "simple" ? createSimpleColumns() : createAdvancedColumns();
}

export function createDefaultColumns(): Column[] {
  return createPresetColumns("advanced");
}

export function deriveKeyPrefix(boardName: string): string {
  const letters = boardName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);

  if (letters.length === 0) {
    return "KBG";
  }
  if (letters.length === 1) {
    return (letters[0] ?? "KBG").slice(0, 3);
  }
  return letters
    .map((word) => word[0] ?? "")
    .join("")
    .slice(0, 4);
}

export function createDefaultCardFields(
  overrides: Partial<Card> &
    Pick<Card, "id" | "title" | "createdAt" | "updatedAt">,
): Card {
  const type: CardType = overrides.type ?? "task";
  const columnId = overrides.columnId ?? "backlog";
  return {
    id: overrides.id,
    type,
    columnId,
    order: overrides.order ?? 0,
    title: overrides.title,
    description: overrides.description ?? "",
    priority: overrides.priority ?? "medium",
    tags: overrides.tags ?? [],
    category: overrides.category ?? null,
    linkedCardIds: overrides.linkedCardIds ?? [],
    linkedFiles: overrides.linkedFiles ?? [],
    checklist: overrides.checklist ?? [],
    notes: overrides.notes ?? "",
    ideaStatus: overrides.ideaStatus ?? "inbox",
    explorationNotes: overrides.explorationNotes ?? "",
    noteStatus: overrides.noteStatus ?? "active",
    pinned: overrides.pinned ?? false,
    favorite: overrides.favorite ?? false,
    taskStatus: overrides.taskStatus ?? inferTaskStatusFromColumnId(columnId),
    blocked: overrides.blocked ?? false,
    blockerReason: overrides.blockerReason ?? null,
    dueDate: overrides.dueDate ?? null,
    acceptanceCriteria: overrides.acceptanceCriteria ?? "",
    assignee: overrides.assignee ?? null,
    gitBranch: overrides.gitBranch ?? null,
    gitCommits: overrides.gitCommits ?? [],
    createdAt: overrides.createdAt,
    updatedAt: overrides.updatedAt,
    archivedAt: overrides.archivedAt ?? null,
  };
}

export function createSeedStore(
  nowIso: string = new Date().toISOString(),
): KanbanStoreData {
  const defaultBoard: Board = {
    id: "board-default",
    name: "Product Delivery Pipeline",
    description:
      "Track ideas from Backlog through Plan, Develop, Test, UAT, Deploy, and Complete.",
    status: "active",
    workspacePath: null,
    keyPrefix: "KBG",
    nextCardNumber: 2,
    columns: createDefaultColumns(),
    cards: [
      createDefaultCardFields({
        id: "KBG-01",
        type: "task",
        columnId: "backlog",
        order: 0,
        title: "Link your project workspace & customize column actions",
        description:
          "Open the Actions tab to tune prompts or attach shell commands (such as pnpm test) to any stage, and set a workspace path in board settings to enable shell actions and linked file navigation.",
        priority: "medium",
        tags: ["onboarding", "workflow"],
        linkedFiles: [],
        checklist: [
          {
            id: "chk-1",
            text: "Set workspacePath in Board settings (optional)",
            done: false,
          },
          {
            id: "chk-2",
            text: "Review stage actions in the Actions tab",
            done: false,
          },
          {
            id: "chk-3",
            text: "Move this card across stages using ← / →",
            done: false,
          },
        ],
        notes: "",
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    ],
    actionHistory: [],
    messages: [],
    pendingInstructions: [],
    decisions: [],
    agentRuns: [],
    activityEvents: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    version: 2,
    activeBoardId: defaultBoard.id,
    boards: [defaultBoard],
  };
}
