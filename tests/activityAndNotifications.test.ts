import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import {
  classifyActivityActor,
  filterActivityEvents,
} from "../src/shared/activity.js";
import { computeNotificationCounts } from "../src/shared/notifications.js";
import type { ActivityEvent, Board } from "../src/shared/types.js";

describe("Activity filtering & Notification state", () => {
  let tempDir: string;
  let repo: SqliteRepository;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-activity-"),
    );
    repo = new SqliteRepository(tempDir);
  });

  afterEach(async () => {
    repo.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("classifies actors into user, agent, and system categories", () => {
    expect(classifyActivityActor("system")).toBe("system");
    expect(classifyActivityActor("bridge")).toBe("system");
    expect(classifyActivityActor("")).toBe("system");
    expect(classifyActivityActor("agent")).toBe("agent");
    expect(classifyActivityActor("agent:reviewer")).toBe("agent");
    expect(classifyActivityActor("mcp")).toBe("agent");
    expect(classifyActivityActor("david")).toBe("user");
    expect(classifyActivityActor("user")).toBe("user");
  });

  it("filters ActivityEvent records by actorCategory, eventType, cardId, and search", () => {
    const events: ActivityEvent[] = [
      {
        id: "evt-1",
        projectId: "board-1",
        cardId: "KBG-1",
        eventType: "TaskMoved",
        actor: "david",
        payload: { fromColumn: "Backlog", toColumn: "Develop" },
        createdAt: "2026-12-09T00:00:00.000Z",
      },
      {
        id: "evt-2",
        projectId: "board-1",
        cardId: "KBG-1",
        eventType: "AgentRunCompleted",
        actor: "agent",
        payload: { summary: "Implemented tests" },
        createdAt: "2026-12-09T00:01:00.000Z",
      },
      {
        id: "evt-3",
        projectId: "board-1",
        cardId: null,
        eventType: "InstructionFailed",
        actor: "bridge",
        payload: { instructionId: "ins-1" },
        createdAt: "2026-12-09T00:02:00.000Z",
      },
    ];

    expect(
      filterActivityEvents(events, { actorCategory: "user" }).map((e) => e.id),
    ).toEqual(["evt-1"]);
    expect(
      filterActivityEvents(events, { actorCategory: "agent" }).map((e) => e.id),
    ).toEqual(["evt-2"]);
    expect(
      filterActivityEvents(events, { actorCategory: "system" }).map(
        (e) => e.id,
      ),
    ).toEqual(["evt-3"]);
    expect(
      filterActivityEvents(events, { eventType: "AgentRunCompleted" }).map(
        (e) => e.id,
      ),
    ).toEqual(["evt-2"]);
    expect(
      filterActivityEvents(events, { cardId: "KBG-1" }).map((e) => e.id),
    ).toEqual(["evt-1", "evt-2"]);
    expect(
      filterActivityEvents(events, { cardId: "__none__" }).map((e) => e.id),
    ).toEqual(["evt-3"]);
    expect(
      filterActivityEvents(events, { search: "implemented" }).map((e) => e.id),
    ).toEqual(["evt-2"]);
  });

  it("filters events via ActivityService.listEvents", async () => {
    const activity = new ActivityService(repo);
    await activity.recordEvent({
      cardId: "KBG-1",
      eventType: "CardCreated",
      actor: "user",
    });
    await activity.recordEvent({
      cardId: "KBG-1",
      eventType: "AgentRunStarted",
      actor: "agent",
    });
    await activity.recordEvent({
      cardId: null,
      eventType: "InstructionDelivered",
      actor: "bridge",
    });

    const agentEvents = await activity.listEvents(undefined, {
      actorCategory: "agent",
    });
    expect(agentEvents).toHaveLength(1);
    expect(agentEvents[0]?.eventType).toBe("AgentRunStarted");

    const systemEvents = await activity.listEvents(undefined, {
      actorCategory: "system",
      eventType: "InstructionDelivered",
    });
    expect(systemEvents).toHaveLength(1);
    expect(systemEvents[0]?.actor).toBe("bridge");
  });

  it("computes notification counts for awaiting review, blocked, proposed, and pending instructions", async () => {
    const data = await repo.read();
    const board = data.boards[0] as Board;

    const now = "2026-12-09T00:00:00.000Z";
    board.cards.push(
      {
        id: "KBG-901",
        type: "task",
        columnId: "develop",
        order: 0,
        title: "Blocked active task",
        description: "",
        priority: "high",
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
        taskStatus: "in_progress",
        blocked: true,
        blockerReason: "Waiting on API key",
        dueDate: null,
        assignee: null,
        acceptanceCriteria: "",
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "KBG-902",
        type: "task",
        columnId: "develop",
        order: 1,
        title: "Archived blocked task should not count",
        description: "",
        priority: "low",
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
        blocked: true,
        blockerReason: "Old",
        dueDate: null,
        assignee: null,
        acceptanceCriteria: "",
        archivedAt: now,
        createdAt: now,
        updatedAt: now,
      },
    );

    board.agentRuns.push(
      {
        id: "run-1",
        projectId: board.id,
        taskId: "KBG-901",
        agentSessionId: null,
        status: "awaiting_review",
        startedAt: now,
        completedAt: now,
        summary: "Ready for review",
        result: null,
        error: null,
        blockerReason: null,
        touchedFiles: [],
        conversationId: null,
      },
      {
        id: "run-2",
        projectId: board.id,
        taskId: "KBG-901",
        agentSessionId: null,
        status: "blocked",
        startedAt: now,
        completedAt: null,
        summary: "Blocked run",
        result: null,
        error: null,
        blockerReason: "Missing env",
        touchedFiles: [],
        conversationId: null,
      },
    );

    board.decisions.push(
      {
        id: "dec-1",
        projectId: board.id,
        title: "Use SQLite",
        description: "",
        rationale: "",
        category: "architecture",
        status: "proposed",
        proposedBy: "agent",
        approvedBy: null,
        supersededById: null,
        tags: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "dec-2",
        projectId: board.id,
        title: "Approved decision",
        description: "",
        rationale: "",
        category: "conventions",
        status: "approved",
        proposedBy: "user",
        approvedBy: "user",
        supersededById: null,
        tags: [],
        createdAt: now,
        updatedAt: now,
      },
    );

    board.pendingInstructions.push(
      {
        id: "ins-1",
        projectId: board.id,
        taskId: null,
        conversationId: null,
        content: "Queued",
        status: "queued",
        createdAt: now,
        deliveredAt: null,
        acknowledgedAt: null,
        retryCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        error: null,
      },
      {
        id: "ins-2",
        projectId: board.id,
        taskId: null,
        conversationId: null,
        content: "Failed",
        status: "failed",
        createdAt: now,
        deliveredAt: null,
        acknowledgedAt: null,
        retryCount: 1,
        lastAttemptAt: now,
        nextRetryAt: now,
        error: "Timeout",
      },
    );

    const counts = computeNotificationCounts(board);
    expect(counts).toEqual({
      awaitingReviewRuns: 1,
      blockedTasks: 1,
      blockedRuns: 1,
      proposedDecisions: 1,
      pendingInstructions: 2,
      failedInstructions: 1,
      totalAttention: 6,
    });
  });
});
