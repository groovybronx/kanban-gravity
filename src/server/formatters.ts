import type {
  Card,
  Decision,
  GitCommitLink,
  GitWorkspaceStatus,
  KanbanViewPayload,
  Message,
  PendingInstruction,
} from "../shared/types.js";
import {
  isActiveAgentRun,
  isPendingInstruction,
} from "../shared/notifications.js";
import type { SearchKnowledgeResult } from "../shared/knowledgeSearch.js";
import type { ProjectContextBundle } from "./services/KnowledgeService.js";
import type { StageTransitionResult } from "./services/taskStageTransition.js";

/** Collapse whitespace and truncate text to a bounded preview length. */
export function truncateText(value: string, maxLen = 140): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

/** Return the type-specific business status label for a card. */
function getCardStatusLabel(card: Card): string {
  if (card.type === "idea") return card.ideaStatus;
  if (card.type === "note") return card.noteStatus;
  return card.taskStatus;
}

/** Format a single-line summary for a card in list views. */
function formatCardSummaryLine(card: Card): string {
  const meta: string[] = [card.priority, getCardStatusLabel(card)];
  if (card.blocked) {
    meta.push("BLOCKED");
  }
  if (card.checklist.length > 0) {
    const doneCount = card.checklist.filter((item) => item.done).length;
    meta.push(`checklist ${doneCount}/${card.checklist.length}`);
  }
  if (card.tags.length > 0) {
    meta.push(`tags: ${card.tags.join(", ")}`);
  }

  const previewSource = card.description.trim() || card.notes.trim();
  const preview = previewSource ? ` — ${truncateText(previewSource, 120)}` : "";
  return `- [${card.type}] ${card.id}: ${card.title} (${meta.join(" | ")})${preview}`;
}

/** Format a single-line summary for a pending instruction. */
function formatInstructionLine(ins: PendingInstruction): string {
  const taskLabel = ins.taskId ? `task:${ins.taskId}` : "project";
  return `- [${ins.id}] (${ins.status}, ${taskLabel}): ${truncateText(ins.content, 200)}`;
}

/** Format a single-line summary for a decision record. */
function formatDecisionLine(decision: Decision): string {
  const body = decision.description.trim() || decision.rationale.trim();
  const preview = body ? ` — ${truncateText(body, 140)}` : "";
  return `- [${decision.id}] (${decision.status}) ${decision.title}${preview}`;
}

/** Format a single-line summary for a conversation message. */
function formatMessageLine(msg: Message, maxLen?: number): string {
  const scope = msg.cardId ? ` (${msg.cardId})` : "";
  const body =
    maxLen !== undefined ? truncateText(msg.content, maxLen) : msg.content;
  return `- [${msg.createdAt}] ${msg.authorType}${scope}: ${body}`;
}

/**
 * Format full card details (metadata, description, acceptance criteria, notes,
 * checklist, linked files/cards, and git refs) for MCP text output.
 */
export function formatCardDetailsText(
  card: Card,
  columnTitle?: string,
): string {
  const lines: string[] = [`Card ${card.id} (${card.type}): ${card.title}`];

  const metaParts: string[] = [
    `Stage: ${columnTitle ?? card.columnId}`,
    `Priority: ${card.priority}`,
    `Status: ${getCardStatusLabel(card)}`,
  ];
  if (card.blocked) {
    metaParts.push(
      card.blockerReason ? `BLOCKED (${card.blockerReason})` : "BLOCKED",
    );
  }
  lines.push(metaParts.join(" | "));

  if (card.tags.length > 0) lines.push(`Tags: ${card.tags.join(", ")}`);
  if (card.category) lines.push(`Category: ${card.category}`);
  if (card.assignee) lines.push(`Assignee: ${card.assignee}`);
  if (card.dueDate) lines.push(`Due: ${card.dueDate}`);
  if (card.gitBranch) lines.push(`Git Branch: ${card.gitBranch}`);
  if (card.archivedAt) lines.push(`Archived: ${card.archivedAt}`);

  if (card.description.trim()) {
    lines.push("", "## Description", card.description.trim());
  }
  if (card.acceptanceCriteria.trim()) {
    lines.push("", "## Acceptance Criteria", card.acceptanceCriteria.trim());
  }
  if (card.notes.trim()) {
    lines.push("", "## Notes", card.notes.trim());
  }
  if (card.explorationNotes.trim()) {
    lines.push("", "## Exploration Notes", card.explorationNotes.trim());
  }
  if (card.checklist.length > 0) {
    const doneCount = card.checklist.filter((item) => item.done).length;
    lines.push("", `## Checklist (${doneCount}/${card.checklist.length})`);
    for (const item of card.checklist) {
      lines.push(`- [${item.done ? "x" : " "}] ${item.text} (${item.id})`);
    }
  }
  if (card.linkedFiles.length > 0) {
    lines.push("", "## Linked Files");
    for (const file of card.linkedFiles) {
      lines.push(`- ${file}`);
    }
  }
  if (card.linkedCardIds.length > 0) {
    lines.push("", "## Linked Cards");
    for (const linkedId of card.linkedCardIds) {
      lines.push(`- ${linkedId}`);
    }
  }
  if (card.gitCommits.length > 0) {
    lines.push("", "## Git Commits");
    for (const commit of card.gitCommits) {
      lines.push(
        commit.subject
          ? `- ${commit.shortSha}: ${commit.subject}`
          : `- ${commit.shortSha}`,
      );
    }
  }

  return lines.join("\n");
}

/** Format a structured project context bundle for MCP text output. */
export function formatProjectContextText(bundle: ProjectContextBundle): string {
  const lines: string[] = [
    `Context for ${bundle.project.name} (${bundle.project.id})`,
    `Workspace: ${bundle.project.workspacePath ?? "(not linked)"}`,
  ];
  if (bundle.tokenEstimate !== undefined) {
    lines.push(
      `Token estimate: ~${bundle.tokenEstimate}${bundle.truncated ? " (truncated)" : ""}`,
    );
  }

  lines.push("", "## Active Task");
  if (bundle.activeTask) {
    lines.push(formatCardDetailsText(bundle.activeTask));
  } else {
    lines.push("(none)");
  }

  lines.push("", `## Approved Decisions (${bundle.approvedDecisions.length})`);
  if (bundle.approvedDecisions.length > 0) {
    lines.push(...bundle.approvedDecisions.map(formatDecisionLine));
  } else {
    lines.push("(none)");
  }

  lines.push("", `## Pinned Notes (${bundle.pinnedNotes.length})`);
  if (bundle.pinnedNotes.length > 0) {
    lines.push(...bundle.pinnedNotes.map(formatCardSummaryLine));
  } else {
    lines.push("(none)");
  }

  lines.push("", `## Linked Cards (${bundle.linkedCards.length})`);
  if (bundle.linkedCards.length > 0) {
    lines.push(...bundle.linkedCards.map(formatCardSummaryLine));
  } else {
    lines.push("(none)");
  }

  lines.push("", `## Recent Messages (${bundle.recentMessages.length})`);
  if (bundle.recentMessages.length > 0) {
    lines.push(
      ...bundle.recentMessages.map((msg) => formatMessageLine(msg, 180)),
    );
  } else {
    lines.push("(none)");
  }

  lines.push(
    "",
    `## Pending Instructions (${bundle.pendingInstructions.length})`,
  );
  if (bundle.pendingInstructions.length > 0) {
    lines.push(...bundle.pendingInstructions.map(formatInstructionLine));
  } else {
    lines.push("(none)");
  }

  if (bundle.activeAgentRuns.length > 0) {
    lines.push("", `## Active Agent Runs (${bundle.activeAgentRuns.length})`);
    for (const run of bundle.activeAgentRuns) {
      const summary = run.summary ? `: ${truncateText(run.summary, 120)}` : "";
      lines.push(`- [${run.id}] ${run.taskId} (${run.status})${summary}`);
    }
  }

  return lines.join("\n");
}

/** Format conversation messages for MCP text output. */
export function formatConversationText(messages: Message[]): string {
  const lines = [`Retrieved ${messages.length} message(s).`];
  if (messages.length > 0) {
    lines.push("", ...messages.map((msg) => formatMessageLine(msg)));
  }
  return lines.join("\n");
}

/** Format card search results for MCP text output. */
export function formatCardSearchText(cards: Card[]): string {
  const lines = [`Found ${cards.length} card(s).`];
  if (cards.length > 0) {
    lines.push("", ...cards.map(formatCardSummaryLine));
  }
  return lines.join("\n");
}

/** Format knowledge search results for MCP text output. */
export function formatKnowledgeSearchText(
  result: SearchKnowledgeResult,
): string {
  const lines: string[] = [
    `Found ${result.decisions.length} decision(s), ${result.notes.length} note(s), ${result.cards.length} card(s), and ${result.messages.length} message(s).`,
  ];

  if (result.decisions.length > 0) {
    lines.push("", "## Decisions", ...result.decisions.map(formatDecisionLine));
  }
  if (result.notes.length > 0) {
    lines.push("", "## Notes", ...result.notes.map(formatCardSummaryLine));
  }
  if (result.cards.length > 0) {
    lines.push("", "## Cards", ...result.cards.map(formatCardSummaryLine));
  }
  if (result.messages.length > 0) {
    lines.push(
      "",
      "## Messages",
      ...result.messages.map((msg) => formatMessageLine(msg, 160)),
    );
  }

  return lines.join("\n");
}

/** Format pending instructions for MCP text output. */
export function formatPendingInstructionsText(
  instructions: PendingInstruction[],
): string {
  const lines = [`Found ${instructions.length} pending instruction(s).`];
  if (instructions.length > 0) {
    lines.push("", ...instructions.map(formatInstructionLine));
  }
  return lines.join("\n");
}

/**
 * Format workspace Git status (branch, ahead/behind, bounded modified files,
 * and recent commits) for MCP text output.
 */
export function formatGitStatusText(status: GitWorkspaceStatus): string {
  if (!status.available) {
    return `Git unavailable: ${status.error ?? "No Git repository found."}`;
  }

  const lines = [
    `Git branch: ${status.branch ?? "(unknown)"} (${status.isDirty ? `${status.modifiedFiles.length} modified` : "clean"})`,
    `HEAD: ${status.headSha ? status.headSha.slice(0, 8) : "(no commits)"} | ahead ${status.ahead}, behind ${status.behind}`,
  ];

  if (status.modifiedFiles.length > 0) {
    const shownFiles = status.modifiedFiles.slice(0, 20);
    lines.push(
      "",
      `Modified files (${status.modifiedFiles.length}):`,
      ...shownFiles.map((f) => `- [${f.status}] ${f.path}`),
    );
    if (status.modifiedFiles.length > shownFiles.length) {
      lines.push(
        `… and ${status.modifiedFiles.length - shownFiles.length} more modified file(s).`,
      );
    }
  }

  if (status.recentCommits.length > 0) {
    const shownCommits = status.recentCommits.slice(0, 10);
    lines.push(
      "",
      `Recent commits (${status.recentCommits.length}):`,
      ...shownCommits.map(
        (c) => `- ${c.shortSha} ${truncateText(c.subject, 100)}`,
      ),
    );
    if (status.recentCommits.length > shownCommits.length) {
      lines.push(
        `… and ${status.recentCommits.length - shownCommits.length} more commit(s).`,
      );
    }
  }

  return lines.join("\n");
}

/** Format a concise board overview summary for MCP tool text output. */
export function formatBoardSummaryText(view: KanbanViewPayload): string {
  const { board } = view;
  const activeTasks = board.cards.filter(
    (card) => card.type === "task" && card.archivedAt === null,
  );
  const counts = board.columns.map((col) => {
    const count = activeTasks.filter((card) => card.columnId === col.id).length;
    return `${col.title}: ${count}`;
  });

  const activeRunsCount = board.agentRuns.filter((run) =>
    isActiveAgentRun(run),
  ).length;
  const pendingInstructionsCount = board.pendingInstructions.filter((ins) =>
    isPendingInstruction(ins, { includeDelivered: true, includeFailed: false }),
  ).length;

  const lines = [
    `Board: ${board.name} (${board.id})`,
    board.workspacePath
      ? `Workspace: ${board.workspacePath}`
      : "Workspace: (not linked)",
    `Pipeline: ${counts.join(" | ")}`,
    `Total tasks: ${activeTasks.length} (Total cards: ${board.cards.length}) | Active runs: ${activeRunsCount} | Pending instructions: ${pendingInstructionsCount}`,
  ];

  if (activeTasks.length > 0) {
    lines.push("", "Tasks:");
    for (const col of board.columns) {
      const colCards = activeTasks
        .filter((card) => card.columnId === col.id)
        .sort((a, b) => a.order - b.order);
      for (const card of colCards) {
        lines.push(
          `- [${col.title}] ${card.id}: ${card.title} (${card.priority})`,
        );
      }
    }
  }
  return lines.join("\n");
}

/** Format the result of linking Git metadata to a card for MCP text output. */
export function formatGitLinkSummaryText(
  result: {
    changed: boolean;
    card: { id: string };
    linkedBranch: string | null;
    addedCommits: GitCommitLink[];
    removedCommits: GitCommitLink[];
    addedFiles: string[];
    warnings: string[];
  },
  requestedBranch?: string | null,
): string {
  if (!result.changed && result.warnings.length === 0) {
    return `No Git context changes applied to ${result.card.id}.`;
  }
  const parts = [
    result.changed
      ? `Updated Git context on ${result.card.id}`
      : `No Git context changes applied to ${result.card.id}`,
  ];
  if (result.linkedBranch) {
    parts.push(`branch: ${result.linkedBranch}`);
  } else if (requestedBranch === null) {
    parts.push("branch unlinked");
  }
  if (result.addedCommits.length > 0) {
    parts.push(
      `+${result.addedCommits.length} commit(s): ${result.addedCommits.map((c) => c.shortSha).join(", ")}`,
    );
  }
  if (result.removedCommits.length > 0) {
    parts.push(
      `-${result.removedCommits.length} commit(s): ${result.removedCommits.map((c) => c.shortSha).join(", ")}`,
    );
  }
  if (result.addedFiles.length > 0) {
    parts.push(`+${result.addedFiles.length} file(s)`);
  }
  if (result.warnings.length > 0) {
    parts.push(`warnings: ${result.warnings.join(" | ")}`);
  }
  return parts.join(" · ");
}

/** Format stage auto-advance and WIP limit notices for agent run MCP output. */
export function formatStageTransitionNote(
  taskId: string,
  stageTransition: StageTransitionResult,
  missingTargetLabel: string,
): string {
  const notes: string[] = [];
  if (stageTransition.moved) {
    notes.push(
      `Moved ${taskId} to "${stageTransition.toColumnTitle ?? stageTransition.toColumnId}" (${stageTransition.taskStatus}).`,
    );
  } else if (stageTransition.skippedReason === "missing_column") {
    notes.push(
      `Stage auto-advance skipped: target column "${missingTargetLabel}" not found on board.`,
    );
  }
  if (stageTransition.wipWarning) {
    notes.push(`Warning: ${stageTransition.wipWarning}`);
  }
  return notes.length > 0 ? ` ${notes.join(" ")}` : "";
}
