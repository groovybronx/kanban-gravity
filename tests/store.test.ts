import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KanbanStore, KanbanStoreError } from "../src/server/store.js";

describe("KanbanStore", () => {
  let tempDir: string;
  let store: KanbanStore;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kanban-gravity-store-"));
    store = new KanbanStore(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("seeds the 7 default stages on first read", async () => {
    const view = await store.getViewPayload();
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
    const initial = await store.getViewPayload();
    await expect(store.deleteBoard(initial.board.id)).rejects.toThrow(
      KanbanStoreError,
    );

    const created = await store.createBoard({
      name: "Mobile Release",
      description: "iOS and Android delivery",
      workspacePath: tempDir,
      keyPrefix: "MOB",
    });
    expect(created.boards).toHaveLength(2);
    expect(created.board.name).toBe("Mobile Release");
    expect(created.board.keyPrefix).toBe("MOB");

    const updated = await store.updateBoard({
      boardId: created.board.id,
      name: "Mobile Release v2",
    });
    expect(updated.board.name).toBe("Mobile Release v2");

    const afterDelete = await store.deleteBoard(created.board.id);
    expect(afterDelete.boards).toHaveLength(1);
    expect(afterDelete.activeBoardId).toBe(initial.board.id);
  });

  it("creates, updates, moves, and deletes cards cleanly", async () => {
    const { card, view: afterCreate } = await store.createCard({
      title: "Implement OAuth refresh",
      description: "Handle token expiry cleanly",
      priority: "high",
      tags: ["auth", "backend"],
    });

    expect(card.id).toBe("KBG-02");
    expect(card.columnId).toBe("backlog");
    expect(afterCreate.board.cards).toHaveLength(2);

    const { card: moved } = await store.moveCard({
      cardId: card.id,
      targetColumnId: "develop",
    });
    expect(moved.columnId).toBe("develop");

    const { card: updated } = await store.updateCard({
      cardId: card.id,
      priority: "critical",
      notes: "Verified with unit tests",
    });
    expect(updated.priority).toBe("critical");
    expect(updated.notes).toBe("Verified with unit tests");

    const afterDelete = await store.deleteCard(undefined, card.id);
    expect(afterDelete.board.cards.some((c) => c.id === card.id)).toBe(false);
  });

  it("refuses to remove a column that still holds cards", async () => {
    const view = await store.getViewPayload();
    const withoutBacklog = view.board.columns.filter((c) => c.id !== "backlog");
    await expect(
      store.saveColumns(view.board.id, withoutBacklog),
    ).rejects.toThrow(/still contains cards/);
  });

  it("fails loudly on corrupt JSON without wiping data", async () => {
    await fs.writeFile(store.getFilePath(), "{ broken json", "utf8");
    await expect(store.getViewPayload()).rejects.toThrow(/invalid JSON/i);
  });

  it("handles concurrent card creations without corruption", async () => {
    await store.getViewPayload();
    await Promise.all([
      store.createCard({ title: "Card A" }),
      store.createCard({ title: "Card B" }),
      store.createCard({ title: "Card C" }),
      store.createCard({ title: "Card D" }),
    ]);
    const finalView = await store.getViewPayload();
    expect(finalView.board.cards).toHaveLength(5);
    const ids = new Set(finalView.board.cards.map((c) => c.id));
    expect(ids.size).toBe(5);
  });
});
