import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { AgentService } from "../src/server/services/AgentService.js";
import { CardService } from "../src/server/services/CardService.js";
import { ConversationService } from "../src/server/services/ConversationService.js";
import { KnowledgeService } from "../src/server/services/KnowledgeService.js";
import { KanbanStore } from "../src/server/store.js";

describe("V1 Application Services", () => {
  let tempDir: string;
  let store: KanbanStore;
  let activity: ActivityService;
  let cards: CardService;
  let conversations: ConversationService;
  let knowledge: KnowledgeService;
  let agents: AgentService;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-services-"),
    );
    store = new KanbanStore(tempDir);
    activity = new ActivityService(store);
    cards = new CardService(store, activity);
    conversations = new ConversationService(store, activity);
    knowledge = new KnowledgeService(store, activity);
    agents = new AgentService(store, activity);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("creates typed cards (idea/note/task), archives without deleting, and converts ideas while preserving the original", async () => {
    const { card: idea } = await cards.createCard({
      type: "idea",
      title: "Offline sync mode",
      content: "Support local queue when disconnected.",
      tags: ["sync", "offline"],
    });
    expect(idea.type).toBe("idea");
    expect(idea.ideaStatus).toBe("inbox");

    const { card: note } = await cards.createCard({
      type: "note",
      title: "SQLite WAL note",
      content: "Use WAL mode in P2.",
      pinned: true,
    });
    expect(note.type).toBe("note");
    expect(note.pinned).toBe(true);

    const conversion = await cards.convertIdeaToTasks({
      ideaId: idea.id,
      tasks: [
        { title: "Implement offline queue" },
        { title: "Add retry UI", columnId: "plan" },
      ],
    });
    expect(conversion.tasks).toHaveLength(2);
    expect(conversion.idea.ideaStatus).toBe("converted");
    expect(conversion.idea.linkedCardIds).toEqual(
      conversion.tasks.map((t) => t.id),
    );
    for (const task of conversion.tasks) {
      expect(task.type).toBe("task");
      expect(task.linkedCardIds).toContain(idea.id);
    }

    // Archiving preserves the card and excludes it from default search
    const archivedNote = await cards.archiveCard(undefined, note.id);
    expect(archivedNote.archivedAt).not.toBeNull();
    expect(archivedNote.noteStatus).toBe("archived");

    const activeNotes = await cards.searchCards({ type: "note" });
    expect(activeNotes).toHaveLength(0);

    const allNotes = await cards.searchCards({
      type: "note",
      includeArchived: true,
    });
    expect(allNotes).toHaveLength(1);
  });

  it("enforces Decision workflow (never auto-approved) and builds bounded context", async () => {
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Build ContextBuilder",
    });
    const { card: pinnedNote } = await cards.createCard({
      type: "note",
      title: "API convention",
      content: "Always validate with Zod.",
      pinned: true,
    });
    expect(pinnedNote.pinned).toBe(true);

    const proposed = await knowledge.proposeDecision({
      title: "Use Zod at all boundaries",
      rationale: "Strict runtime validation",
      proposedBy: "agent",
    });
    expect(proposed.status).toBe("proposed");
    expect(proposed.approvedBy).toBeNull();

    const rejected = await knowledge.proposeDecision({
      title: "Skip tests",
      proposedBy: "agent",
    });
    await knowledge.rejectDecision(undefined, rejected.id, "david");

    const approved = await knowledge.approveDecision(
      undefined,
      proposed.id,
      "david",
    );
    expect(approved.status).toBe("approved");
    expect(approved.approvedBy).toBe("david");

    const bundle = await knowledge.buildContext(undefined, task.id);
    expect(bundle.activeTask?.id).toBe(task.id);
    expect(bundle.approvedDecisions.map((d) => d.id)).toEqual([proposed.id]);
    expect(bundle.pinnedNotes.map((n) => n.id)).toEqual([pinnedNote.id]);
  });

  it("tracks PendingInstruction lifecycle (queued -> delivered -> acknowledged / failed)", async () => {
    const ins = await conversations.queueInstruction({
      content: "Run pnpm test before finishing",
    });
    expect(ins.status).toBe("queued");

    const pending = await conversations.getPendingInstructions();
    expect(pending.map((i) => i.id)).toEqual([ins.id]);

    const failed = await conversations.failInstruction(
      undefined,
      ins.id,
      "Side pane closed",
    );
    expect(failed.status).toBe("failed");
    expect(failed.retryCount).toBe(1);

    const delivered = await conversations.markDelivered(undefined, ins.id);
    expect(delivered.status).toBe("delivered");
    expect(delivered.deliveredAt).not.toBeNull();

    const acked = await conversations.acknowledgeInstruction(undefined, ins.id);
    expect(acked.status).toBe("acknowledged");
    expect(acked.acknowledgedAt).not.toBeNull();

    const remaining = await conversations.getPendingInstructions();
    expect(remaining).toHaveLength(0);
  });

  it("tracks AgentRun transitions and blocker reporting", async () => {
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Implement OAuth",
    });

    const run = await agents.startRun({
      taskId: task.id,
      agentSessionId: "session-1",
    });
    expect(run.status).toBe("running");

    const completed = await agents.completeRun({
      runId: run.id,
      summary: "Implemented OAuth flow",
      touchedFiles: ["src/auth.ts"],
    });
    expect(completed.status).toBe("awaiting_review");

    const approved = await agents.approveRun(undefined, run.id);
    expect(approved.status).toBe("approved");

    const blockedResult = await agents.reportBlocker({
      taskId: task.id,
      blockerReason: "Missing OAUTH_CLIENT_SECRET in env",
    });
    expect(blockedResult.run.status).toBe("blocked");
    expect(blockedResult.card.blocked).toBe(true);
    expect(blockedResult.card.blockerReason).toBe(
      "Missing OAUTH_CLIENT_SECRET in env",
    );

    const events = await activity.listEvents(undefined, { cardId: task.id });
    expect(events.map((e) => e.eventType)).toContain("AgentRunBlocked");
  });
});
