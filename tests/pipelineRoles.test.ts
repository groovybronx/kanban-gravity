import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { createDefaultColumns } from "../src/server/seedDefaults.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { AgentService } from "../src/server/services/AgentService.js";
import { BoardService } from "../src/server/services/BoardService.js";
import { CardService } from "../src/server/services/CardService.js";
import { GitService } from "../src/server/services/GitService.js";
import {
  advanceTaskStageInBoard,
  advanceTaskToNextStageInBoard,
} from "../src/server/services/taskStageTransition.js";
import type { Board, Card, Column } from "../src/shared/types.js";

const tempDirs: string[] = [];

async function createStack() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kg-pipeline-roles-"));
  tempDirs.push(dir);
  const repo = new SqliteRepository(dir);
  const activity = new ActivityService();
  const git = new GitService(repo, activity);
  const boards = new BoardService(repo, activity);
  const cards = new CardService(repo, activity);
  const agents = new AgentService(repo, activity, git);
  return { repo, boards, cards, agents };
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function makeTestBoard(
  columns: Column[],
  initialColumnId: string,
): {
  board: Board;
  card: Card;
} {
  const now = new Date().toISOString();
  const card: Card = {
    id: "KBG-01",
    projectId: "board-test",
    type: "task",
    title: "Pipeline task",
    description: "",
    columnId: initialColumnId,
    order: 0,
    priority: "medium",
    taskStatus: "backlog",
    blocked: false,
    blockerReason: null,
    tags: [],
    checklist: [],
    linkedFiles: [],
    linkedCardIds: [],
    notes: "",
    pinned: false,
    archivedAt: null,
    gitBranch: null,
    gitCommits: [],
    createdAt: now,
    updatedAt: now,
  };
  const board: Board = {
    id: "board-test",
    name: "Test",
    description: "",
    status: "active",
    workspacePath: null,
    keyPrefix: "KBG",
    nextCardNumber: 2,
    columns,
    cards: [card],
    messages: [],
    pendingInstructions: [],
    decisions: [],
    agentRuns: [],
    actionHistory: [],
    activityEvents: [],
    createdAt: now,
    updatedAt: now,
  };
  return { board, card };
}

describe("Batch 5 — Pipeline role resolution & integrity", () => {
  it("prioritizes explicit Column.role over conflicting ID/alias (id='test' with role='active', id='qa' with role='review')", () => {
    const columns: Column[] = [
      {
        id: "inbox",
        title: "Inbox",
        order: 0,
        color: "slate",
        wipLimit: null,
        role: "backlog",
      },
      {
        id: "test",
        title: "Test",
        order: 1,
        color: "teal",
        wipLimit: null,
        role: "active",
      },
      {
        id: "qa",
        title: "QA",
        order: 2,
        color: "amber",
        wipLimit: null,
        role: "review",
      },
      {
        id: "shipped",
        title: "Shipped",
        order: 3,
        color: "emerald",
        wipLimit: null,
        role: "done",
      },
    ];
    const { board, card } = makeTestBoard(columns, "inbox");

    // Advancing to 'develop' (active) should pick id='test' (role='active')
    const toDevelop = advanceTaskStageInBoard(board, card, "develop", {
      actor: "agent",
    });
    expect(toDevelop.moved).toBe(true);
    expect(toDevelop.toColumnId).toBe("test");

    // Advancing to 'test' (review) MUST NOT stay on id='test' (role='active'); it must pick id='qa' (role='review')
    const toReview = advanceTaskStageInBoard(board, card, "test", {
      actor: "agent",
    });
    expect(toReview.moved).toBe(true);
    expect(toReview.toColumnId).toBe("qa");
    expect(toReview.taskStatus).toBe("review");
  });

  it("remains compatible with legacy columns that have no explicit role", () => {
    const columns = createDefaultColumns().map(
      ({ role: _role, ...rest }) => rest,
    ) as Column[];
    const { board, card } = makeTestBoard(columns, "backlog");

    const toDev = advanceTaskStageInBoard(board, card, "develop", {
      actor: "agent",
    });
    expect(toDev.moved).toBe(true);
    expect(toDev.toColumnId).toBe("develop");

    const toTest = advanceTaskStageInBoard(board, card, "test", {
      actor: "agent",
    });
    expect(toTest.moved).toBe(true);
    expect(toTest.toColumnId).toBe("test");
  });

  it("handles two columns sharing the same role and missing target columns safely", () => {
    const columns: Column[] = [
      {
        id: "backlog",
        title: "Backlog",
        order: 0,
        color: "slate",
        wipLimit: null,
        role: "backlog",
      },
      {
        id: "build-1",
        title: "Build 1",
        order: 1,
        color: "teal",
        wipLimit: null,
        role: "active",
      },
      {
        id: "build-2",
        title: "Build 2",
        order: 2,
        color: "teal",
        wipLimit: null,
        role: "active",
      },
      {
        id: "done",
        title: "Done",
        order: 3,
        color: "emerald",
        wipLimit: null,
        role: "done",
      },
    ];
    const { board, card } = makeTestBoard(columns, "backlog");

    const toActive = advanceTaskStageInBoard(board, card, "develop", {
      actor: "agent",
    });
    expect(toActive.moved).toBe(true);
    expect(toActive.toColumnId).toBe("build-1");

    // No review column exists -> returns missing_column without moving into done
    const toReview = advanceTaskStageInBoard(board, card, "test", {
      actor: "agent",
    });
    expect(toReview.moved).toBe(false);
    expect(toReview.skippedReason).toBe("missing_column");
    expect(card.columnId).toBe("build-1");
  });

  it("works across Simple, Advanced, and custom presets with human approveRun", async () => {
    const { boards, cards, agents } = await createStack();
    const { board: simpleBoard } = await boards.createBoard({
      name: "Simple Board",
      preset: "simple",
    });
    const { card: task } = await cards.createCard({
      boardId: simpleBoard.id,
      type: "task",
      title: "Simple task",
    });

    const { run } = await agents.startRunWithTransition({
      boardId: simpleBoard.id,
      taskId: task.id,
    });
    const completed = await agents.completeRunWithTransition({
      boardId: simpleBoard.id,
      runId: run.id,
      summary: "Ready",
    });
    expect(completed.stageTransition.moved).toBe(true);

    const approved = await agents.approveRun(simpleBoard.id, run.id);
    expect(approved.status).toBe("approved");

    const finalCard = (await cards.getCard(simpleBoard.id, task.id)).card;
    const doneCol = simpleBoard.columns.find((c) => c.role === "done")!;
    expect(finalCard.columnId).toBe(doneCol.id);
    expect(
      advanceTaskToNextStageInBoard(simpleBoard, finalCard, { allowDone: true })
        .moved,
    ).toBe(false);
  });
});
