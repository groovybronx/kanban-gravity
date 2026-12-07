import type { Board, Column, KanbanStoreData } from "./types.js";

export function createDefaultColumns(): Column[] {
  return [
    {
      id: "backlog",
      title: "Backlog",
      color: "slate",
      order: 0,
      wipLimit: null,
      action: {
        kind: "agent_prompt",
        label: "Refine Idea",
        target: "current",
        promptTemplate:
          'Refine the Kanban idea {{card.id}} — "{{card.title}}".\n\nDescription:\n{{card.description}}\n\nClarify scope, assumptions, edge cases, and concrete acceptance criteria. Once refined, offer to update the card and move it to Plan.',
      },
    },
    {
      id: "plan",
      title: "Plan",
      color: "blue",
      order: 1,
      wipLimit: 3,
      action: {
        kind: "agent_prompt",
        label: "Draft Plan",
        target: "current",
        promptTemplate:
          'Draft a structured implementation plan for {{card.id}} — "{{card.title}}" (Board: {{board.name}}, Workspace: {{board.workspacePath}}).\n\nContext:\n{{card.description}}\n\nNotes:\n{{card.notes}}\n\nBreak down files to touch, risks, and verification steps.',
      },
    },
    {
      id: "develop",
      title: "Develop",
      color: "teal",
      order: 2,
      wipLimit: 2,
      action: {
        kind: "agent_prompt",
        label: "Implement",
        target: "current",
        promptTemplate:
          'Implement {{card.id}} — "{{card.title}}".\n\nRequirements:\n{{card.description}}\n\nNotes & linked files:\n{{card.notes}}\n{{card.linkedFiles}}\n\nWrite clean, strictly typed code with unit tests, then update the Kanban card progress.',
      },
    },
    {
      id: "test",
      title: "Test",
      color: "amber",
      order: 3,
      wipLimit: 3,
      action: {
        kind: "agent_prompt",
        label: "Run & Fix Tests",
        target: "current",
        promptTemplate:
          'Run the test suite and typechecks for {{card.id}} — "{{card.title}}" in {{board.workspacePath}}. Diagnose and fix any failures, then summarize verification evidence.',
      },
    },
    {
      id: "uat",
      title: "UAT",
      color: "violet",
      order: 4,
      wipLimit: 2,
      action: {
        kind: "agent_prompt",
        label: "UAT Checklist",
        target: "current",
        promptTemplate:
          'Prepare a User Acceptance Testing (UAT) checklist for {{card.id}} — "{{card.title}}". Verify edge cases, UX polish, error handling, and acceptance criteria.',
      },
    },
    {
      id: "deploy",
      title: "Deploy",
      color: "cyan",
      order: 5,
      wipLimit: 2,
      action: {
        kind: "agent_prompt",
        label: "Prepare Release",
        target: "current",
        promptTemplate:
          'Prepare deployment/release for {{card.id}} — "{{card.title}}". Run final build verification, draft concise release notes or a PR description, and list any rollout checks.',
      },
    },
    {
      id: "complete",
      title: "Complete",
      color: "emerald",
      order: 6,
      wipLimit: null,
      action: {
        kind: "agent_prompt",
        label: "Retro & Handoff",
        target: "current",
        promptTemplate:
          'Summarize the completed work for {{card.id}} — "{{card.title}}", capture key lessons learned, and confirm documentation is synced.',
      },
    },
  ];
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

export function createSeedStore(
  nowIso: string = new Date().toISOString(),
): KanbanStoreData {
  const defaultBoard: Board = {
    id: "board-default",
    name: "Product Delivery Pipeline",
    description:
      "Track ideas from Backlog through Plan, Develop, Test, UAT, Deploy, and Complete.",
    workspacePath: null,
    keyPrefix: "KBG",
    nextCardNumber: 2,
    columns: createDefaultColumns(),
    cards: [
      {
        id: "KBG-01",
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
      },
    ],
    actionHistory: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    version: 1,
    activeBoardId: defaultBoard.id,
    boards: [defaultBoard],
  };
}
