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
import {
  computeNotificationCounts,
  getActiveBlockedRuns,
} from "../src/shared/notifications.js";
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

  it("classifies actors into user, agent, and system categories (including AgentRun events with custom session IDs)", () => {
    expect(classifyActivityActor("system")).toBe("system");
    expect(classifyActivityActor("bridge")).toBe("system");
    expect(classifyActivityActor("")).toBe("system");
    expect(classifyActivityActor("agent")).toBe("agent");
    expect(classifyActivityActor("agent:reviewer")).toBe("agent");
    expect(classifyActivityActor("mcp")).toBe("agent");
    expect(classifyActivityActor("david")).toBe("user");
    expect(classifyActivityActor("user")).toBe("user");
    // Custom session IDs on AgentRun* events must still classify as agent
    expect(classifyActivityActor("conv-abc-123", "AgentRunStarted")).toBe(
      "agent",
    );
    expect(classifyActivityActor("session-xyz", "AgentRunBlocked")).toBe(
      "agent",
    );
  });

  it("filters ActivityEvent records by actorCategory, eventType, cardScope/cardId, and search without sentinel collisions", () => {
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
        actor: "custom-session-id",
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
      {
        id: "evt-4",
        projectId: "board-1",
        cardId: "all",
        eventType: "CardCreated",
        actor: "david",
        payload: {},
        createdAt: "2026-12-09T00:03:00.000Z",
      },
      {
        id: "evt-5",
        projectId: "board-1",
        cardId: "__none__",
        eventType: "CardCreated",
        actor: "david",
        payload: {},
        createdAt: "2026-12-09T00:04:00.000Z",
      },
    ];

    expect(
      filterActivityEvents(events, { actorCategory: "user" }).map((e) => e.id),
    ).toEqual(["evt-1", "evt-4", "evt-5"]);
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
      filterActivityEvents(events, { cardScope: "card", cardId: "KBG-1" }).map(
        (e) => e.id,
      ),
    ).toEqual(["evt-1", "evt-2"]);
    expect(
      filterActivityEvents(events, { cardScope: "project_wide" }).map(
        (e) => e.id,
      ),
    ).toEqual(["evt-3"]);
    // Literal IDs "all" and "__none__" match exact cards without colliding with filter modes
    expect(
      filterActivityEvents(events, { cardScope: "card", cardId: "all" }).map(
        (e) => e.id,
      ),
    ).toEqual(["evt-4"]);
    expect(
      filterActivityEvents(events, {
        cardScope: "card",
        cardId: "__none__",
      }).map((e) => e.id),
    ).toEqual(["evt-5"]);
    expect(
      filterActivityEvents(events, { search: "implemented" }).map((e) => e.id),
    ).toEqual(["evt-2"]);
  });

  it("filters events via ActivityService.appendEvent and filterActivityEvents", async () => {
    await repo.update((data) => {
      const board = repo.resolveBoard(data);
      ActivityService.appendEvent(board, {
        cardId: "KBG-1",
        eventType: "CardCreated",
        actor: "user",
      });
      ActivityService.appendEvent(board, {
        cardId: "KBG-1",
        eventType: "AgentRunStarted",
        actor: "session-999",
      });
      ActivityService.appendEvent(board, {
        cardId: null,
        eventType: "InstructionDelivered",
        actor: "bridge",
      });
      ActivityService.appendEvent(board, {
        cardId: "all",
        eventType: "CardUpdated",
        actor: "user",
      });
    });

    const board = repo.resolveBoard(await repo.read());
    const agentEvents = filterActivityEvents(board.activityEvents, {
      cardScope: "all",
      actorCategory: "agent",
    });
    expect(agentEvents).toHaveLength(1);
    expect(agentEvents[0]?.eventType).toBe("AgentRunStarted");

    const systemEvents = filterActivityEvents(board.activityEvents, {
      cardScope: "all",
      actorCategory: "system",
      eventType: "InstructionDelivered",
    });
    expect(systemEvents).toHaveLength(1);
    expect(systemEvents[0]?.actor).toBe("bridge");

    const exactAllCardEvents = filterActivityEvents(board.activityEvents, {
      cardScope: "card",
      cardId: "all",
    });
    expect(exactAllCardEvents).toHaveLength(1);
    expect(exactAllCardEvents[0]?.cardId).toBe("all");
  });

  it("computes deduplicated notification counts across blocked tasks/runs, awaiting review, proposed decisions, and instructions", async () => {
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
        gitBranch: null,
        gitCommits: [],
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
      {
        id: "KBG-903",
        type: "task",
        columnId: "develop",
        order: 2,
        title: "Unblocked task with historical blocked run",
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
        taskStatus: "in_progress",
        blocked: false,
        blockerReason: null,
        dueDate: null,
        assignee: null,
        acceptanceCriteria: "",
        gitBranch: null,
        gitCommits: [],
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "KBG-904",
        type: "task",
        columnId: "develop",
        order: 3,
        title: "Task with run blocked via status update without blockerReason",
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
        taskStatus: "in_progress",
        blocked: false,
        blockerReason: null,
        dueDate: null,
        assignee: null,
        acceptanceCriteria: "",
        gitBranch: null,
        gitCommits: [],
        archivedAt: null,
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
        gitBranch: null,
        gitCommitSha: null,
        conversationId: null,
      },
      {
        id: "run-2",
        projectId: board.id,
        taskId: "KBG-901",
        agentSessionId: null,
        status: "blocked",
        startedAt: now,
        completedAt: now,
        summary: "Blocked run on KBG-901 (deduplicated with KBG-901)",
        result: null,
        error: null,
        blockerReason: "Missing env",
        touchedFiles: [],
        gitBranch: null,
        gitCommitSha: null,
        conversationId: null,
      },
      {
        id: "run-3",
        projectId: board.id,
        taskId: "KBG-903",
        agentSessionId: null,
        status: "blocked",
        startedAt: now,
        completedAt: now,
        summary: "Historical blocked run whose task was unblocked",
        result: null,
        error: null,
        blockerReason: "Resolved earlier",
        touchedFiles: [],
        gitBranch: null,
        gitCommitSha: null,
        conversationId: null,
      },
      {
        id: "run-4",
        projectId: board.id,
        taskId: "KBG-904",
        agentSessionId: null,
        status: "blocked",
        startedAt: now,
        completedAt: null,
        summary: "Blocked via updateRun without blockerReason",
        result: null,
        error: null,
        blockerReason: null,
        touchedFiles: [],
        gitBranch: null,
        gitCommitSha: null,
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

    expect(getActiveBlockedRuns(board).map((r) => r.id)).toEqual([
      "run-2",
      "run-4",
    ]);

    const counts = computeNotificationCounts(board);
    expect(counts).toEqual({
      awaitingReviewRuns: 1,
      blockedTasks: 1,
      blockedRuns: 2,
      blockedTotal: 2, // distinct tasks: KBG-901 and KBG-904
      proposedDecisions: 1,
      pendingInstructions: 2,
      failedInstructions: 1,
      totalAttention: 6, // 1 awaiting + 2 blockedTotal + 1 proposed + 2 instructions
    });
  });
});
