import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { AgentService } from "../src/server/services/AgentService.js";
import { BoardService } from "../src/server/services/BoardService.js";
import { CardService } from "../src/server/services/CardService.js";
import { ConversationService } from "../src/server/services/ConversationService.js";
import { KnowledgeService } from "../src/server/services/KnowledgeService.js";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import {
  advanceTaskStageInBoard,
  advanceTaskToNextStageInBoard,
} from "../src/server/services/taskStageTransition.js";
import {
  inferTaskStatusFromColumn,
  inferTaskStatusFromColumnId,
} from "../src/shared/defaults.js";

describe("V1 Application Services", () => {
  let tempDir: string;
  let store: SqliteRepository;
  let activity: ActivityService;
  let boards: BoardService;
  let cards: CardService;
  let conversations: ConversationService;
  let knowledge: KnowledgeService;
  let agents: AgentService;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-services-"),
    );
    store = new SqliteRepository(tempDir);
    activity = new ActivityService(store);
    boards = new BoardService(store);
    cards = new CardService(store, activity);
    conversations = new ConversationService(store, activity);
    knowledge = new KnowledgeService(store, activity);
    agents = new AgentService(store, activity);
  });

  afterEach(async () => {
    store.close();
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

    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      agentSessionId: "session-1",
    });
    expect(run.status).toBe("running");

    const { run: completed } = await agents.completeRunWithTransition({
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

    const events = store
      .resolveBoard(await store.read())
      .activityEvents.filter((e) => e.cardId === task.id);
    expect(events.map((e) => e.eventType)).toContain("AgentRunBlocked");
  });

  it("automates stage progression across AgentRun lifecycle with guardrails", async () => {
    expect(inferTaskStatusFromColumnId("deploy")).toBe("review");

    // 1. Nominal progression: backlog -> develop -> test, with actor: "agent"
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Automate stage progression",
    });
    expect(task.columnId).toBe("backlog");

    const started = await agents.startRunWithTransition({
      taskId: task.id,
      summary: "Starting implementation",
    });
    expect(started.stageTransition.moved).toBe(true);
    expect(started.stageTransition.toColumnId).toBe("develop");
    expect(started.stageTransition.taskStatus).toBe("in_progress");

    const completed = await agents.completeRunWithTransition({
      runId: started.run.id,
      summary: "Implementation ready for test",
    });
    expect(completed.stageTransition.moved).toBe(true);
    expect(completed.stageTransition.toColumnId).toBe("test");
    expect(completed.stageTransition.taskStatus).toBe("review");

    const events = store
      .resolveBoard(await store.read())
      .activityEvents.filter((e) => e.cardId === task.id);
    const movedEvents = events.filter((e) => e.eventType === "TaskMoved");
    expect(movedEvents.length).toBeGreaterThanOrEqual(2);
    expect(movedEvents.every((e) => e.actor === "agent")).toBe(true);

    // 2. No-downgrade guard: card moved to uat must not regress to develop on follow-up run
    await cards.moveCard({ cardId: task.id, targetColumnId: "uat" });
    const followUp = await agents.startRunWithTransition({
      taskId: task.id,
      summary: "Follow-up check",
    });
    expect(followUp.stageTransition.moved).toBe(false);
    expect(followUp.stageTransition.skippedReason).toBe(
      "already_at_or_beyond_target",
    );
    await agents.completeRunWithTransition({
      runId: followUp.run.id,
      summary: "Follow-up complete",
    });

    // 3. Opt-out via autoAdvance: false & failed run does not advance
    const { card: optOutTask } = await cards.createCard({
      type: "task",
      title: "Opt-out task",
    });
    const optOutStart = await agents.startRunWithTransition({
      taskId: optOutTask.id,
      autoAdvance: false,
    });
    expect(optOutStart.stageTransition.moved).toBe(false);
    expect(optOutStart.stageTransition.skippedReason).toBe("opted_out");

    const failedComplete = await agents.completeRunWithTransition({
      runId: optOutStart.run.id,
      status: "failed",
      summary: "Build failed",
    });
    expect(failedComplete.stageTransition.moved).toBe(false);
    expect(failedComplete.stageTransition.skippedReason).toBe("run_failed");

    // 4. Concurrent active run blocks premature advance on complete
    const { card: concurrentTask } = await cards.createCard({
      type: "task",
      title: "Concurrent task",
    });
    const runA = await agents.startRunWithTransition({
      taskId: concurrentTask.id,
    });
    const runB = await agents.startRunWithTransition({
      taskId: concurrentTask.id,
    });
    const completeA = await agents.completeRunWithTransition({
      runId: runA.run.id,
      summary: "Part A done",
    });
    expect(completeA.stageTransition.moved).toBe(false);
    expect(completeA.stageTransition.skippedReason).toBe(
      "concurrent_active_run",
    );
    const completeB = await agents.completeRunWithTransition({
      runId: runB.run.id,
      summary: "Part B done",
    });
    expect(completeB.stageTransition.moved).toBe(true);
    expect(completeB.stageTransition.toColumnId).toBe("test");

    // 5. WIP limit warning & missing column no-op on custom board
    const data = await store.read();
    const board = store.resolveBoard(data);

    await boards.saveColumns(
      board.id,
      board.columns.map((c) =>
        c.id === "develop" ? { ...c, wipLimit: 1 } : c,
      ),
    );
    const { card: existingInDevelop } = await cards.createCard({
      type: "task",
      title: "Already in develop",
      columnId: "develop",
    });
    expect(existingInDevelop.columnId).toBe("develop");

    const { card: wipTask } = await cards.createCard({
      type: "task",
      title: "Exceeds WIP",
    });
    const wipStart = await agents.startRunWithTransition({
      taskId: wipTask.id,
    });
    expect(wipStart.stageTransition.moved).toBe(true);
    expect(wipStart.stageTransition.wipWarning).toContain("WIP limit");

    await cards.moveCard({
      cardId: existingInDevelop.id,
      targetColumnId: "complete",
    });
    await cards.moveCard({ cardId: wipTask.id, targetColumnId: "complete" });

    await boards.saveColumns(
      board.id,
      board.columns.filter((c) => c.id !== "develop"),
    );
    const { card: missingColTask } = await cards.createCard({
      type: "task",
      title: "Missing develop column",
    });
    const missingStart = await agents.startRunWithTransition({
      taskId: missingColTask.id,
    });
    expect(missingStart.stageTransition.moved).toBe(false);
    expect(missingStart.stageTransition.skippedReason).toBe("missing_column");
  });

  it("syncs AgentRun touchedFiles into card linkedFiles when missing", async () => {
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Sync touched files",
      linkedFiles: ["src/existing.ts"],
    });

    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      summary: "Working on feature",
    });

    // Incremental updateRun adds missing files and deduplicates against existing
    await agents.updateRun({
      runId: run.id,
      touchedFiles: ["src/existing.ts", "src/new-a.ts", "  src/new-a.ts  "],
    });

    let { card: updated } = await cards.getCard(undefined, task.id);
    expect(updated.linkedFiles).toEqual(["src/existing.ts", "src/new-a.ts"]);

    // completeRun appends any remaining new files without removing earlier ones
    await agents.completeRunWithTransition({
      runId: run.id,
      summary: "Finished feature",
      touchedFiles: ["src/new-a.ts", "src/new-b.ts"],
    });

    ({ card: updated } = await cards.getCard(undefined, task.id));
    expect(updated.linkedFiles).toEqual([
      "src/existing.ts",
      "src/new-a.ts",
      "src/new-b.ts",
    ]);

    // Respects the 30-file schema cap on card.linkedFiles
    const { card: cappedTask } = await cards.createCard({
      type: "task",
      title: "Capped linked files",
      linkedFiles: Array.from({ length: 28 }, (_, i) => `src/file-${i}.ts`),
    });
    const { run: cappedRun } = await agents.startRunWithTransition({
      taskId: cappedTask.id,
    });
    await agents.completeRunWithTransition({
      runId: cappedRun.id,
      summary: "Touched many files",
      touchedFiles: [
        "src/extra-1.ts",
        "src/extra-2.ts",
        "src/extra-3.ts",
        "src/extra-4.ts",
      ],
    });
    const { card: cappedCard } = await cards.getCard(undefined, cappedTask.id);
    expect(cappedCard.linkedFiles).toHaveLength(30);
    expect(cappedCard.linkedFiles.slice(-2)).toEqual([
      "src/extra-1.ts",
      "src/extra-2.ts",
    ]);
  });

  it("enforces bidirectional AgentRun <-> Card.blocked sync and multi-run guard", async () => {
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Bidirectional blocked sync",
    });

    const { run: run1 } = await agents.startRunWithTransition({
      taskId: task.id,
      summary: "Run 1",
    });
    const { run: run2 } = await agents.startRunWithTransition({
      taskId: task.id,
      summary: "Run 2",
    });

    const blockedRun1 = await agents.updateRun({
      runId: run1.id,
      status: "blocked",
      blockerReason: "Need API key",
    });
    expect(blockedRun1.blockerReason).toBe("Need API key");

    let { card } = await cards.getCard(undefined, task.id);
    expect(card.blocked).toBe(true);
    expect(card.blockerReason).toBe("Need API key");

    const blockedRun2 = await agents.updateRun({
      runId: run2.id,
      status: "blocked",
      error: "Missing fixture",
    });
    expect(blockedRun2.blockerReason).toBe("Missing fixture");

    // Unblocking run1 must NOT clear card.blocked while run2 is still blocked
    const unblockedRun1 = await agents.updateRun({
      runId: run1.id,
      status: "running",
    });
    expect(unblockedRun1.blockerReason).toBeNull();
    ({ card } = await cards.getCard(undefined, task.id));
    expect(card.blocked).toBe(true);

    // Unblocking run2 clears card.blocked and card.blockerReason
    await agents.updateRun({
      runId: run2.id,
      status: "queued",
    });
    ({ card } = await cards.getCard(undefined, task.id));
    expect(card.blocked).toBe(false);
    expect(card.blockerReason).toBeNull();

    const events = store
      .resolveBoard(await store.read())
      .activityEvents.filter((e) => e.cardId === task.id);
    expect(events.some((e) => e.eventType === "AgentRunBlocked")).toBe(true);
  });

  it("CardService.updateCard({ blocked: false, blockerReason: 'stale' }) forces null and requeues blocked runs", async () => {
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Manual unblock sync",
    });

    const { run } = await agents.startRunWithTransition({ taskId: task.id });
    await agents.reportBlocker({
      taskId: task.id,
      runId: run.id,
      blockerReason: "Waiting on dependency",
    });

    const updated = await cards.updateCard({
      cardId: task.id,
      blocked: false,
      blockerReason: "stale",
    });
    expect(updated.blocked).toBe(false);
    expect(updated.blockerReason).toBeNull();

    const data = await store.read();
    const board = data.boards[0]!;
    const syncedRun = board.agentRuns.find((r) => r.id === run.id)!;
    expect(syncedRun.status).toBe("queued");
    expect(syncedRun.blockerReason).toBeNull();

    // Manual block leaves running runs untouched and prevents stage auto-advance
    const { run: runningRun } = await agents.startRunWithTransition({
      taskId: task.id,
      runId: run.id,
    });
    expect(runningRun.status).toBe("running");

    await cards.updateCard({
      cardId: task.id,
      blocked: true,
      blockerReason: "Manual hold",
    });
    const afterBlockData = await store.read();
    const afterBlockBoard = afterBlockData.boards[0]!;
    expect(afterBlockBoard.agentRuns.find((r) => r.id === run.id)?.status).toBe(
      "running",
    );

    const blockedCard = afterBlockBoard.cards.find((c) => c.id === task.id)!;
    const transition = advanceTaskStageInBoard(
      afterBlockBoard,
      blockedCard,
      "test",
      { actor: "agent", now: new Date().toISOString() },
    );
    expect(transition.moved).toBe(false);
    expect(transition.skippedReason).toBe("task_blocked");
  });

  it("enforces AgentRun state transitions and emits AgentRunApproved", async () => {
    const { card: task } = await cards.createCard({
      type: "task",
      title: "State machine guards",
    });

    const { run } = await agents.startRunWithTransition({ taskId: task.id });
    await agents.updateRun({
      runId: run.id,
      status: "blocked",
      blockerReason: "Blocked before completion",
    });

    await expect(
      agents.completeRunWithTransition({
        runId: run.id,
        status: "awaiting_review",
        summary: "Trying to complete while blocked",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    // Unblock, complete, and verify updateRun rejects awaiting_review & approved
    await agents.updateRun({ runId: run.id, status: "running" });
    await agents.completeRunWithTransition({
      runId: run.id,
      status: "awaiting_review",
      summary: "Ready for review",
    });

    await expect(
      agents.updateRun({ runId: run.id, status: "running" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    const approved = await agents.approveRun(undefined, run.id);
    expect(approved.status).toBe("approved");

    await expect(
      agents.updateRun({ runId: run.id, summary: "Post-approval edit" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    const events = store
      .resolveBoard(await store.read())
      .activityEvents.filter((e) => e.cardId === task.id);
    expect(events.some((e) => e.eventType === "AgentRunApproved")).toBe(true);
  });

  it("advanceTaskStageInBoard resolves custom columns by alias and never targets done", async () => {
    const data = await store.read();
    const board = data.boards[0]!;
    board.columns = [
      { id: "col-backlog", title: "Backlog", order: 0, wipLimit: null },
      { id: "doing", title: "In Progress", order: 1, wipLimit: null },
      { id: "qa-stage", title: "QA", order: 2, wipLimit: null },
      { id: "done", title: "Done", order: 3, wipLimit: null },
    ];
    const now = new Date().toISOString();
    board.cards.push({
      id: "KAN-99",
      type: "task",
      columnId: "col-backlog",
      order: 0,
      title: "Custom board task",
      description: "",
      priority: "medium",
      tags: [],
      category: null,
      linkedFiles: [],
      linkedCardIds: [],
      checklist: [],
      notes: "",
      ideaStatus: "inbox",
      explorationNotes: "",
      noteStatus: "active",
      pinned: false,
      favorite: false,
      taskStatus: "todo",
      blocked: false,
      blockerReason: null,
      acceptanceCriteria: "",
      assignee: null,
      gitBranch: null,
      gitPrUrl: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const card = board.cards.find((c) => c.id === "KAN-99")!;
    const devRes = advanceTaskStageInBoard(board, card, "develop", {
      actor: "agent",
      now,
    });
    expect(devRes.moved).toBe(true);
    expect(devRes.toColumnId).toBe("doing");

    const testRes = advanceTaskStageInBoard(board, card, "test", {
      actor: "agent",
      now,
    });
    expect(testRes.moved).toBe(true);
    expect(testRes.toColumnId).toBe("qa-stage");

    // When no matching custom column exists, returns missing_column without targeting done
    board.columns = [
      { id: "col-backlog", title: "Backlog", order: 0, wipLimit: null },
      { id: "done", title: "Done", order: 1, wipLimit: null },
    ];
    card.columnId = "col-backlog";
    const missingRes = advanceTaskStageInBoard(board, card, "test", {
      actor: "agent",
      now,
    });
    expect(missingRes.moved).toBe(false);
    expect(missingRes.skippedReason).toBe("missing_column");
  });

  it("supports Simple (4-col) and Advanced (7-col) English board presets", async () => {
    const advView = await boards.createBoard({ name: "Advanced Board" });
    expect(advView.board.columns.map((c) => c.title)).toEqual([
      "Backlog",
      "Plan",
      "Develop",
      "Test",
      "UAT",
      "Deploy",
      "Complete",
    ]);
    expect(advView.board.columns.map((c) => c.role)).toEqual([
      "backlog",
      "active",
      "active",
      "review",
      "review",
      "review",
      "done",
    ]);

    const simpleView = await boards.createBoard({
      name: "Simple Board",
      preset: "simple",
    });
    expect(simpleView.board.columns.map((c) => c.title)).toEqual([
      "Backlog",
      "In Progress",
      "Review",
      "Done",
    ]);
    expect(simpleView.board.columns.map((c) => c.role)).toEqual([
      "backlog",
      "active",
      "review",
      "done",
    ]);
  });

  it("uses explicit Column.role in inferTaskStatusFromColumn and advanceTaskStageInBoard", async () => {
    const data = await store.read();
    const board = data.boards[0]!;
    board.columns = [
      {
        id: "col-0",
        title: "Intake",
        role: "backlog",
        color: "slate",
        order: 0,
        wipLimit: null,
        action: null,
      },
      {
        id: "col-1",
        title: "Coding",
        role: "active",
        color: "teal",
        order: 1,
        wipLimit: null,
        action: null,
      },
      {
        id: "col-2",
        title: "QA Gate",
        role: "review",
        color: "amber",
        order: 2,
        wipLimit: null,
        action: null,
      },
      {
        id: "col-3",
        title: "Shipped",
        role: "done",
        color: "emerald",
        order: 3,
        wipLimit: null,
        action: null,
      },
    ];
    expect(inferTaskStatusFromColumn(board.columns[0]!)).toBe("todo");
    expect(inferTaskStatusFromColumn(board.columns[1]!)).toBe("in_progress");
    expect(inferTaskStatusFromColumn(board.columns[2]!)).toBe("review");
    expect(inferTaskStatusFromColumn(board.columns[3]!)).toBe("done");

    const now = new Date().toISOString();
    const card = board.cards[0]!;
    card.columnId = "col-0";
    card.taskStatus = "todo";

    const res = advanceTaskStageInBoard(board, card, "develop", {
      actor: "agent",
      now,
    });
    expect(res.moved).toBe(true);
    expect(res.toColumnId).toBe("col-1");

    // Step-by-step helper refuses to enter done unless allowDone is true
    card.columnId = "col-2";
    const blockedDone = advanceTaskToNextStageInBoard(board, card, {
      actor: "agent",
      now,
      allowDone: false,
    });
    expect(blockedDone.moved).toBe(false);
    expect(blockedDone.skippedReason).toBe("opted_out");
  });

  it("advances tasks sequentially along column.order on AgentService.approveRun", async () => {
    const { card: task } = await cards.createCard({
      title: "Sequential progression task",
      columnId: "develop",
    });

    // Develop -> Test on completeRunWithTransition(awaiting_review)
    const { run: run1 } = await agents.startRunWithTransition({
      taskId: task.id,
    });
    const completed1 = await agents.completeRunWithTransition({
      runId: run1.id,
      status: "awaiting_review",
      summary: "Implemented",
    });
    expect(completed1.stageTransition.toColumnId).toBe("test");

    // Human approves -> Test -> UAT
    await agents.approveRun(undefined, run1.id);
    expect((await cards.getCard(undefined, task.id)).card.columnId).toBe("uat");

    // Human approves next run -> UAT -> Deploy
    const { run: run2 } = await agents.startRunWithTransition({
      taskId: task.id,
    });
    await agents.completeRunWithTransition({
      runId: run2.id,
      status: "awaiting_review",
      summary: "UAT verified",
      autoAdvance: false,
    });
    await agents.approveRun(undefined, run2.id);
    expect((await cards.getCard(undefined, task.id)).card.columnId).toBe(
      "deploy",
    );

    // Human approves final run -> Deploy -> Complete (done)
    const { run: run3 } = await agents.startRunWithTransition({
      taskId: task.id,
    });
    await agents.completeRunWithTransition({
      runId: run3.id,
      status: "awaiting_review",
      summary: "Release ready",
      autoAdvance: false,
    });
    await agents.approveRun(undefined, run3.id);
    const { card: finalCard } = await cards.getCard(undefined, task.id);
    expect(finalCard.columnId).toBe("complete");
    expect(finalCard.taskStatus).toBe("done");

    // Simple board: In Progress -> Review -> Done
    const simpleBoard = await boards.createBoard({
      name: "Simple Flow",
      preset: "simple",
    });
    const { card: simpleTask } = await cards.createCard({
      boardId: simpleBoard.board.id,
      title: "Simple task",
      columnId: "in_progress",
    });
    const { run: sRun } = await agents.startRunWithTransition({
      boardId: simpleBoard.board.id,
      taskId: simpleTask.id,
    });
    const sCompleted = await agents.completeRunWithTransition({
      boardId: simpleBoard.board.id,
      runId: sRun.id,
      status: "awaiting_review",
      summary: "Done coding",
    });
    expect(sCompleted.stageTransition.toColumnId).toBe("review");

    await agents.approveRun(simpleBoard.board.id, sRun.id);
    const { card: simpleDone } = await cards.getCard(
      simpleBoard.board.id,
      simpleTask.id,
    );
    expect(simpleDone.columnId).toBe("done");
    expect(simpleDone.taskStatus).toBe("done");
  });
});
