import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createKanbanMcpServer } from "../src/server/mcp.js";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { KanbanStore, KanbanStoreError } from "../src/server/store.js";
import { KanbanViewPayloadSchema } from "../src/shared/types.js";

describe("SqliteRepository & Controlled Migrations", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-sqlite-"),
    );
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("seeds a fresh database, persists mutations across restarts, and supports FTS5 search", async () => {
    const repo1 = new SqliteRepository(tempDir);
    const seeded = await repo1.read();
    expect(seeded.version).toBe(2);
    expect(seeded.boards).toHaveLength(1);

    const store1 = new KanbanStore(tempDir, repo1);
    const { card } = await store1.createCard({
      type: "task",
      title: "Implement SQLite FTS5 indexing",
      description: "Full-text search across cards, decisions, and messages",
      tags: ["sqlite", "fts5"],
    });
    repo1.close();

    // Reopen with a new repository instance
    const repo2 = new SqliteRepository(tempDir);
    const reloaded = await repo2.read();
    const found = reloaded.boards[0]?.cards.find((c) => c.id === card.id);
    expect(found).toMatchObject({
      id: card.id,
      title: "Implement SQLite FTS5 indexing",
      tags: ["sqlite", "fts5"],
    });

    const hits = await repo2.searchFts(undefined, "FTS5 indexing!");
    expect(hits.some((h) => h.entityId === card.id)).toBe(true);
    repo2.close();
  });

  it("rolls back failed transactions without corrupting persisted state", async () => {
    const repo = new SqliteRepository(tempDir);
    const before = await repo.read();
    const initialCount = before.boards[0]?.cards.length ?? 0;

    await expect(
      repo.update((data) => {
        data.boards[0]!.name = "Should Rollback";
        throw new Error("Simulated failure");
      }),
    ).rejects.toThrow("Simulated failure");

    const after = await repo.read();
    expect(after.boards[0]?.name).toBe(before.boards[0]?.name);
    expect(after.boards[0]?.cards).toHaveLength(initialCount);
    repo.close();
  });

  it("migrates V1 boards.json -> kanban.db with v1 and v2 backups preserved", async () => {
    const now = "2026-12-01T10:00:00.000Z";
    const v1 = {
      version: 1,
      activeBoardId: "b-v1",
      boards: [
        {
          id: "b-v1",
          name: "Legacy SQLite Migration",
          description: "Test board",
          workspacePath: "/tmp/repo",
          keyPrefix: "SQL",
          nextCardNumber: 2,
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
              id: "complete",
              title: "Complete",
              color: "emerald",
              order: 1,
              wipLimit: null,
              action: null,
            },
          ],
          cards: [
            {
              id: "SQL-1",
              columnId: "complete",
              order: 0,
              title: "Legacy task migrated to SQLite",
              description: "Preserved description",
              priority: "high",
              tags: ["migration"],
              linkedFiles: ["src/server/store.ts"],
              checklist: [{ id: "c1", text: "Verify parity", done: true }],
              notes: "Important note",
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
      JSON.stringify(v1, null, 2),
      "utf8",
    );

    const repo = new SqliteRepository(tempDir);
    const migrated = await repo.read();
    expect(migrated.version).toBe(2);
    expect(migrated.boards[0]?.cards[0]).toMatchObject({
      id: "SQL-1",
      type: "task",
      taskStatus: "done",
      notes: "Important note",
      linkedFiles: ["src/server/store.ts"],
    });

    const v1Bak = JSON.parse(
      await fs.readFile(path.join(tempDir, "boards.v1.bak.json"), "utf8"),
    );
    const v2Bak = JSON.parse(
      await fs.readFile(path.join(tempDir, "boards.v2.bak.json"), "utf8"),
    );
    expect(v1Bak.version).toBe(1);
    expect(v2Bak.version).toBe(2);
    repo.close();
  });

  it("rejects corrupt JSON without creating an incomplete kanban.db", async () => {
    await fs.writeFile(
      path.join(tempDir, "boards.json"),
      "{corrupt-json",
      "utf8",
    );
    const repo = new SqliteRepository(tempDir);
    await expect(repo.read()).rejects.toThrow(KanbanStoreError);
    await expect(fs.access(path.join(tempDir, "kanban.db"))).rejects.toThrow();
    repo.close();
  });

  it("supports full MCP server workflows backed by SqliteRepository", async () => {
    const repo = new SqliteRepository(tempDir);
    const store = new KanbanStore(tempDir, repo);
    const server = createKanbanMcpServer({
      store,
      resolveAppHtml: async () => "<!DOCTYPE html><html></html>",
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "sqlite-mcp-client", version: "1.0.0" });
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const created = await client.callTool({
        name: "kanban_create_card",
        arguments: {
          type: "idea",
          title: "SQLite MCP idea",
          description: "Verify MCP tools work end-to-end with SQLite",
        },
      });
      expect(created.isError).not.toBe(true);
      const view = KanbanViewPayloadSchema.parse(created.structuredContent);
      const idea = view.board.cards.find((c) => c.title === "SQLite MCP idea");
      expect(idea).toBeDefined();

      const converted = await client.callTool({
        name: "card_convert",
        arguments: {
          ideaId: idea!.id,
          tasks: [{ title: "SQLite MCP task" }],
        },
      });
      expect(converted.isError).not.toBe(true);

      const hits = await repo.searchFts(undefined, "SQLite MCP");
      expect(hits.length).toBeGreaterThanOrEqual(2);
    } finally {
      await client.close();
      await server.close();
      repo.close();
    }
  });
});
