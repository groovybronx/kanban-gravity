import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createKanbanMcpServer } from "../src/server/mcp.js";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { CardService } from "../src/server/services/CardService.js";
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
    const cards1 = new CardService(store1, new ActivityService(store1));
    const { card } = await cards1.createCard({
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

  it("handles concurrent cold-start initialization and archives boards.json after COMMIT", async () => {
    const jsonStore = new KanbanStore(tempDir);
    const seeded = await jsonStore.read();
    seeded.boards[0]!.name = "Concurrent Seed Board";
    await jsonStore.update((data) => {
      data.boards[0]!.name = "Concurrent Seed Board";
    });

    const repos = Array.from(
      { length: 4 },
      () => new SqliteRepository(tempDir),
    );
    try {
      const results = await Promise.all(repos.map((r) => r.read()));
      for (const res of results) {
        expect(res.boards[0]?.name).toBe("Concurrent Seed Board");
      }

      const files = await fs.readdir(tempDir);
      expect(files).not.toContain("boards.json");
      expect(files.some((f) => f.startsWith("boards.migrated."))).toBe(true);
      expect(files).toContain("kanban.db");
    } finally {
      for (const r of repos) {
        r.close();
      }
    }
  });

  it("surfaces LOCK_TIMEOUT during cold-start lock contention without unlinking kanban.db", async () => {
    const dbPath = path.join(tempDir, "kanban.db");
    const locker = new DatabaseSync(dbPath);
    locker.exec("BEGIN EXCLUSIVE;");

    const repo = new SqliteRepository(tempDir, { busyTimeoutMs: 50 });
    try {
      await expect(repo.read()).rejects.toMatchObject({
        name: "KanbanStoreError",
        code: "LOCK_TIMEOUT",
      });
      await expect(fs.access(dbPath)).resolves.toBeUndefined();
    } finally {
      repo.close();
      try {
        locker.exec("ROLLBACK;");
      } catch {
        // Ignore rollback error.
      }
      locker.close();
    }
  });

  it("surfaces CORRUPT_STORE on malformed JSON columns without silent fallback", async () => {
    const repo = new SqliteRepository(tempDir);
    await repo.read();
    repo.close();

    const db = new DatabaseSync(path.join(tempDir, "kanban.db"));
    db.exec("UPDATE cards SET tags_json = '{malformed-json';");
    db.close();

    const repo2 = new SqliteRepository(tempDir);
    try {
      await expect(repo2.read()).rejects.toMatchObject({
        name: "KanbanStoreError",
        code: "CORRUPT_STORE",
        message: expect.stringContaining("cards.tags_json"),
      });
    } finally {
      repo2.close();
    }
  });

  it("does not archive boards.json or unlink db if migration validation fails", async () => {
    const jsonPath = path.join(tempDir, "boards.json");
    await fs.writeFile(jsonPath, "{corrupt json", "utf8");

    const repo = new SqliteRepository(tempDir);
    try {
      await expect(repo.read()).rejects.toMatchObject({
        name: "KanbanStoreError",
        code: "CORRUPT_STORE",
      });
      const files = await fs.readdir(tempDir);
      expect(files).toContain("boards.json");
      expect(files.some((f) => f.startsWith("boards.migrated."))).toBe(false);
    } finally {
      repo.close();
    }
  });

  it("migrates legacy columns table without role and backfills inferred roles", async () => {
    const dbPath = path.join(tempDir, "kanban.db");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE store_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE boards (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active', workspace_path TEXT,
        key_prefix TEXT NOT NULL DEFAULT 'KBG', next_card_number INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE columns (
        id TEXT NOT NULL, board_id TEXT NOT NULL, title TEXT NOT NULL,
        color TEXT NOT NULL, sort_order INTEGER NOT NULL, wip_limit INTEGER, action_json TEXT,
        PRIMARY KEY (board_id, id)
      );
      INSERT INTO store_meta (key, value) VALUES ('active_board_id', 'b1'), ('schema_version', '2');
      INSERT INTO boards (id, name, created_at, updated_at) VALUES ('b1', 'Legacy', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO columns (id, board_id, title, color, sort_order) VALUES
        ('backlog', 'b1', 'Backlog', 'slate', 0),
        ('develop', 'b1', 'Develop', 'teal', 1),
        ('uat', 'b1', 'UAT', 'violet', 2),
        ('complete', 'b1', 'Complete', 'emerald', 3);
    `);
    db.close();

    const repo = new SqliteRepository(tempDir);
    try {
      const data = await repo.read();
      const cols = data.boards[0]!.columns;
      expect(cols.map((c) => c.role)).toEqual([
        "backlog",
        "active",
        "review",
        "done",
      ]);
    } finally {
      repo.close();
    }
  });

  it("persists explicit Column.role across write and read", async () => {
    const repo = new SqliteRepository(tempDir);
    try {
      await repo.update((data) => {
        data.boards[0]!.columns.push({
          id: "security-gate",
          title: "Security Gate",
          role: "review",
          color: "amber",
          order: data.boards[0]!.columns.length,
          wipLimit: null,
          action: null,
        });
      });
    } finally {
      repo.close();
    }

    const repo2 = new SqliteRepository(tempDir);
    try {
      const reloaded = await repo2.read();
      const gate = reloaded.boards[0]!.columns.find(
        (c) => c.id === "security-gate",
      );
      expect(gate?.role).toBe("review");
    } finally {
      repo2.close();
    }
  });
});
