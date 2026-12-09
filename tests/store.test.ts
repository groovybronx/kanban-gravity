import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { KanbanStoreError } from "../src/server/storageUtils.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { BoardService } from "../src/server/services/BoardService.js";
import { CardService } from "../src/server/services/CardService.js";

describe("KanbanStore (SQLite)", () => {
  let tempDir: string;
  let store: SqliteRepository;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kanban-gravity-store-"));
    store = new SqliteRepository(tempDir);
  });

  afterEach(async () => {
    store.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("seeds the 7 default stages on first read", async () => {
    const view = await new BoardService(store).getViewPayload();
    expect(view.boards).toHaveLength(1);
    expect(view.board.columns.map((c) => c.title)).toEqual([
      "Backlog",
      "Plan",
      "Develop",
      "Test",
      "UAT",
      "Deploy",
      "Complete",
    ]);
    expect(view.board.cards).toHaveLength(1);
  });

  it("supports multi-board creation, updates, switching, and prevents deleting the last board", async () => {
    const boards = new BoardService(store);
    const initial = await boards.getViewPayload();
    await expect(boards.deleteBoard(initial.board.id)).rejects.toThrow(
      KanbanStoreError,
    );

    const created = await boards.createBoard({
      name: "Mobile Release",
      description: "iOS and Android delivery",
      workspacePath: tempDir,
      keyPrefix: "MOB",
    });
    expect(created.boards).toHaveLength(2);
    expect(created.board.name).toBe("Mobile Release");
    expect(created.board.keyPrefix).toBe("MOB");

    const updated = await boards.updateBoard({
      boardId: created.board.id,
      name: "Mobile Release v2",
    });
    expect(updated.board.name).toBe("Mobile Release v2");

    const afterDelete = await boards.deleteBoard(created.board.id);
    expect(afterDelete.boards).toHaveLength(1);
    expect(afterDelete.activeBoardId).toBe(initial.board.id);
  });

  it("creates, updates, moves, and deletes cards cleanly", async () => {
    const cards = new CardService(store, new ActivityService(store));
    const { card } = await cards.createCard({
      title: "Implement OAuth refresh",
      description: "Handle token expiry cleanly",
      priority: "high",
      tags: ["auth", "backend"],
    });
    const afterCreate = await new BoardService(store).getViewPayload();

    expect(card.id).toBe("KBG-02");
    expect(card.columnId).toBe("backlog");
    expect(afterCreate.board.cards).toHaveLength(2);

    const { card: moved } = await cards.moveCard({
      cardId: card.id,
      targetColumnId: "develop",
    });
    expect(moved.columnId).toBe("develop");

    const updated = await cards.updateCard({
      cardId: card.id,
      priority: "critical",
      notes: "Verified with unit tests",
    });
    expect(updated.priority).toBe("critical");
    expect(updated.notes).toBe("Verified with unit tests");

    const afterDelete = await cards.deleteCard(undefined, card.id);
    expect(afterDelete.board.cards.some((c) => c.id === card.id)).toBe(false);
  });

  it("refuses to remove a column that still holds cards", async () => {
    const boards = new BoardService(store);
    const view = await boards.getViewPayload();
    const withoutBacklog = view.board.columns.filter((c) => c.id !== "backlog");
    await expect(
      boards.saveColumns(view.board.id, withoutBacklog),
    ).rejects.toThrow(/still contains cards/);
  });

  it("fails loudly on corrupt JSON without wiping data", async () => {
    await fs.writeFile(
      path.join(tempDir, "boards.json"),
      "{ broken json",
      "utf8",
    );
    await expect(store.read()).rejects.toThrow(/invalid JSON/i);
  });

  it("handles concurrent card creations without corruption", async () => {
    const cards = new CardService(store, new ActivityService(store));
    const boards = new BoardService(store);
    await boards.getViewPayload();
    await Promise.all([
      cards.createCard({ title: "Card A" }),
      cards.createCard({ title: "Card B" }),
      cards.createCard({ title: "Card C" }),
      cards.createCard({ title: "Card D" }),
    ]);
    const finalView = await boards.getViewPayload();
    expect(finalView.board.cards).toHaveLength(5);
    const ids = new Set(finalView.board.cards.map((c) => c.id));
    expect(ids.size).toBe(5);
  });

  it("migrates v1 store to v2 automatically and creates boards.v1.bak.json", async () => {
    const now = "2026-01-01T00:00:00.000Z";
    const v1Store = {
      version: 1,
      activeBoardId: "board-v1",
      boards: [
        {
          id: "board-v1",
          name: "Legacy Board",
          description: "V1 board",
          workspacePath: null,
          keyPrefix: "LEG",
          nextCardNumber: 3,
          columns: [
            {
              id: "backlog",
              title: "Backlog",
              color: "slate",
              order: 0,
              wipLimit: null,
              action: null,
            },
            {
              id: "develop",
              title: "Develop",
              color: "teal",
              order: 1,
              wipLimit: null,
              action: null,
            },
          ],
          cards: [
            {
              id: "LEG-01",
              columnId: "backlog",
              order: 0,
              title: "Legacy Idea",
              description: "Preserve me",
              priority: "high",
              tags: ["v1"],
              linkedFiles: [],
              checklist: [],
              notes: "Old note",
              createdAt: now,
              updatedAt: now,
            },
            {
              id: "LEG-02",
              columnId: "develop",
              order: 0,
              title: "Active Work",
              description: "",
              priority: "medium",
              tags: [],
              linkedFiles: [],
              checklist: [],
              notes: "",
              createdAt: now,
              updatedAt: now,
            },
          ],
          actionHistory: [],
          createdAt: now,
          updatedAt: now,
        },
      ],
    };

    await fs.writeFile(
      path.join(tempDir, "boards.json"),
      JSON.stringify(v1Store, null, 2),
      "utf8",
    );

    const data = await store.read();
    expect(data.version).toBe(2);
    expect(data.boards[0]?.cards[0]?.type).toBe("task");
    expect(data.boards[0]?.cards[0]?.taskStatus).toBe("todo");
    expect(data.boards[0]?.cards[1]?.taskStatus).toBe("in_progress");
    expect(data.boards[0]?.messages).toEqual([]);
    expect(data.boards[0]?.decisions).toEqual([]);

    const backupPath = path.join(tempDir, "boards.v1.bak.json");
    const backupRaw = await fs.readFile(backupPath, "utf8");
    expect(JSON.parse(backupRaw).version).toBe(1);
  });

  it("auto-updates cards and emits activity after triggered actions", async () => {
    const localStore = new SqliteRepository(tempDir);
    const cards = new CardService(localStore, new ActivityService(localStore));
    const { card: task } = await cards.createCard({
      title: "Run lint check",
      columnId: "backlog",
    });
    const view = await new BoardService(localStore).getViewPayload();
    const boardId = view.activeBoardId;
    expect(task.taskStatus).toBe("todo");

    const dispatched = await cards.recordActionRun({
      boardId,
      cardId: task.id,
      columnId: "backlog",
      columnTitle: "Backlog",
      actionKind: "agent_prompt",
      actionLabel: "Refine Idea",
      status: "dispatched",
      summary: "Sent to active conversation",
    });
    const taskAfterDispatch = dispatched.view.board.cards.find(
      (c) => c.id === task.id,
    );
    expect(taskAfterDispatch?.taskStatus).toBe("preparing");
    expect(dispatched.view.board.activityEvents[0]?.eventType).toBe(
      "CardUpdated",
    );

    const failedShell = await cards.recordActionRun({
      boardId,
      cardId: task.id,
      columnId: "test",
      columnTitle: "Test",
      actionKind: "shell_command",
      actionLabel: "Run Tests",
      status: "failed",
      summary: "exit 1 · pnpm test",
      exitCode: 1,
    });
    const taskAfterFail = failedShell.view.board.cards.find(
      (c) => c.id === task.id,
    );
    expect(taskAfterFail?.blocked).toBe(true);
    expect(taskAfterFail?.blockerReason).toContain("Run Tests failed:");

    const passedShell = await cards.recordActionRun({
      boardId,
      cardId: task.id,
      columnId: "test",
      columnTitle: "Test",
      actionKind: "shell_command",
      actionLabel: "Run Tests",
      status: "success",
      summary: "exit 0 · pnpm test",
      exitCode: 0,
    });
    const taskAfterPass = passedShell.view.board.cards.find(
      (c) => c.id === task.id,
    );
    expect(taskAfterPass?.blocked).toBe(false);
    expect(taskAfterPass?.blockerReason).toBeNull();

    const { card: idea } = await cards.createCard({
      type: "idea",
      title: "New plugin idea",
      columnId: "backlog",
    });
    expect(idea.ideaStatus).toBe("inbox");

    const ideaDispatch = await cards.recordActionRun({
      boardId,
      cardId: idea.id,
      columnId: "backlog",
      columnTitle: "Backlog",
      actionKind: "agent_prompt",
      actionLabel: "Refine Idea",
      status: "dispatched",
      summary: "Sent to active conversation",
    });
    const ideaAfterDispatch = ideaDispatch.view.board.cards.find(
      (c) => c.id === idea.id,
    );
    expect(ideaAfterDispatch?.ideaStatus).toBe("exploring");
  });

  it("rotates v1 backup files non-destructively when boards.v1.bak.json already exists", async () => {
    const existingBakPath = path.join(tempDir, "boards.v1.bak.json");
    await fs.writeFile(existingBakPath, '{"legacy":"keep-me"}\n', "utf8");

    const v1Payload = {
      version: 1,
      activeBoardId: "board-1",
      boards: [
        {
          id: "board-1",
          name: "Legacy Board",
          description: "",
          columns: [
            { id: "backlog", title: "Backlog", color: "slate", order: 0 },
          ],
          cards: [],
          actionHistory: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };
    await fs.writeFile(
      path.join(tempDir, "boards.json"),
      JSON.stringify(v1Payload),
      "utf8",
    );

    const localStore = new SqliteRepository(tempDir);
    const data = await localStore.read();
    localStore.close();
    expect(data.version).toBe(2);

    const keptOriginal = await fs.readFile(existingBakPath, "utf8");
    expect(keptOriginal).toBe('{"legacy":"keep-me"}\n');

    const files = await fs.readdir(tempDir);
    const rotated = files.filter(
      (f) => f.startsWith("boards.v1.bak.") && f !== "boards.v1.bak.json",
    );
    expect(rotated.length).toBe(1);
  });
});
