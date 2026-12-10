import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { BoardService } from "../src/server/services/BoardService.js";
import { CardService } from "../src/server/services/CardService.js";
import { KnowledgeService } from "../src/server/services/KnowledgeService.js";
import {
  DecisionSchema,
  MessageSchema,
  ProjectCardSchema,
} from "../src/shared/types.js";
import { searchBoardKnowledge } from "../src/shared/knowledgeSearch.js";

describe("Batch 6 — SQLite FTS5 consistency, isolation, migration & performance", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-fts-perf-"),
    );
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("indexes cards and decisions, updates on edit, and removes stale hits on archive/delete/restore", async () => {
    const repo = new SqliteRepository(tempDir);
    const activity = new ActivityService(repo);
    const cards = new CardService(repo, activity);
    const knowledge = new KnowledgeService(repo, activity);

    try {
      const { card } = await cards.createCard({
        type: "task",
        title: "AlphaTelemetry ingestion pipeline",
        description: "Collects metrics from edge workers",
        tags: ["telemetry", "edge"],
      });

      const decision = await knowledge.proposeDecision({
        title: "Adopt ClickHouse for telemetry",
        description: "Fast columnar scans for time-series",
        rationale: "Lower storage cost and sub-second aggregations",
        proposedBy: "agent",
        tags: ["telemetry", "storage"],
        category: "architecture",
      });

      // Both card and decision are searchable via FTS5
      const initialHits = await repo.searchFts(undefined, "telemetry");
      expect(initialHits.some((h) => h.entityId === card.id)).toBe(true);
      expect(initialHits.some((h) => h.entityId === decision.id)).toBe(true);

      // Update card content -> old unique token removed, new token indexed
      await cards.updateCard({
        cardId: card.id,
        title: "BetaMetrics ingestion pipeline",
        description: "Collects traces from gateway nodes",
      });

      const oldHits = await repo.searchFts(undefined, "AlphaTelemetry");
      expect(oldHits).toHaveLength(0);

      const updatedHits = await repo.searchFts(undefined, "BetaMetrics");
      expect(updatedHits).toHaveLength(1);
      expect(updatedHits[0]?.entityId).toBe(card.id);

      // Archive card -> must NOT return stale FTS5 hits
      await cards.archiveCard(undefined, card.id, "user");
      const archivedHits = await repo.searchFts(undefined, "BetaMetrics");
      expect(archivedHits).toHaveLength(0);

      // Restore card -> must be searchable again
      await cards.updateCard({ cardId: card.id, restore: true });
      const restoredHits = await repo.searchFts(undefined, "BetaMetrics");
      expect(restoredHits).toHaveLength(1);
      expect(restoredHits[0]?.entityId).toBe(card.id);

      // Hard-remove decision from board -> must NOT return stale FTS5 hits
      await repo.update((data) => {
        const board = repo.resolveBoard(data, undefined);
        board.decisions = board.decisions.filter((d) => d.id !== decision.id);
        return { changed: true, value: undefined };
      });
      const deletedDecisionHits = await repo.searchFts(undefined, "ClickHouse");
      expect(deletedDecisionHits).toHaveLength(0);
    } finally {
      repo.close();
    }
  });

  it("enforces strict board_id isolation and cleans up FTS5 entries on board deletion", async () => {
    const repo = new SqliteRepository(tempDir);
    const activity = new ActivityService(repo);
    const boards = new BoardService(repo, activity);
    const cards = new CardService(repo, activity);

    try {
      const store = await repo.read();
      const boardAId = store.activeBoardId;
      const boardBView = await boards.createBoard({
        name: "Isolated Board B",
        keyPrefix: "ISB",
      });
      const boardBId = boardBView.board.id;

      const { card: cardA } = await cards.createCard({
        boardId: boardAId,
        type: "task",
        title: "QuantumCache eviction policy",
        description: "Board A exclusive token",
      });
      const { card: cardB } = await cards.createCard({
        boardId: boardBId,
        type: "task",
        title: "QuantumCache invalidation hook",
        description: "Board B exclusive token",
      });

      const hitsA = await repo.searchFts(boardAId, "QuantumCache");
      expect(hitsA.map((h) => h.entityId)).toEqual([cardA.id]);
      expect(hitsA.every((h) => h.boardId === boardAId)).toBe(true);

      const hitsB = await repo.searchFts(boardBId, "QuantumCache");
      expect(hitsB.map((h) => h.entityId)).toEqual([cardB.id]);
      expect(hitsB.every((h) => h.boardId === boardBId)).toBe(true);

      // Delete Board B via BoardService -> its FTS entries must be purged while Board A remains searchable
      await boards.deleteBoard(boardBId);

      const hitsAAfterDelete = await repo.searchFts(boardAId, "QuantumCache");
      expect(hitsAAfterDelete.map((h) => h.entityId)).toEqual([cardA.id]);

      const db = new DatabaseSync(path.join(tempDir, "kanban.db"));
      try {
        const remaining = db
          .prepare("SELECT COUNT(*) AS cnt FROM fts_entries WHERE board_id = ?")
          .get(boardBId) as { cnt: number };
        expect(remaining.cnt).toBe(0);
      } finally {
        db.close();
      }
    } finally {
      repo.close();
    }
  });

  it("rebuilds FTS5 index via rebuildFtsIndex() and during v4 -> v5 schema migration", async () => {
    const repo = new SqliteRepository(tempDir);
    const activity = new ActivityService(repo);
    const cards = new CardService(repo, activity);

    const { card: activeCard } = await cards.createCard({
      type: "note",
      title: "ActiveRebuildTarget note",
      description: "Should survive FTS rebuild",
    });
    const { card: archivedCard } = await cards.createCard({
      type: "note",
      title: "StaleArchivedTarget note",
      description: "Should be purged on FTS rebuild/migration",
    });
    await cards.archiveCard(undefined, archivedCard.id, "user");
    const now = new Date().toISOString();
    let seededDecisionId = "";
    let seededMessageId = "";
    await repo.update((data) => {
      const board = repo.resolveBoard(data, undefined);
      const dec = DecisionSchema.parse({
        id: "dec-rebuild-target",
        projectId: board.id,
        title: "DecisionRebuildTarget architecture choice",
        description: "Decision should survive FTS rebuild",
        rationale: "Verified across rebuilds",
        category: "architecture",
        status: "approved",
        proposedBy: "agent",
        approvedBy: "user",
        tags: ["rebuild"],
        createdAt: now,
        updatedAt: now,
      });
      const msg = MessageSchema.parse({
        id: "msg-rebuild-target",
        projectId: board.id,
        conversationId: "conv-rebuild",
        authorType: "user",
        content: "MessageRebuildTarget discussion point",
        createdAt: now,
      });
      board.decisions.push(dec);
      board.messages.push(msg);
      seededDecisionId = dec.id;
      seededMessageId = msg.id;
      return { changed: true, value: undefined };
    });
    repo.close();

    // Simulate a legacy v4 DB where fts_entries had a stale archived card row and missed the active one
    const dbPath = path.join(tempDir, "kanban.db");
    const rawDb = new DatabaseSync(dbPath);
    try {
      const storeRow = rawDb
        .prepare("SELECT value FROM store_meta WHERE key = 'active_board_id'")
        .get() as { value: string };
      const boardId = storeRow.value;

      rawDb.exec("DELETE FROM fts_entries;");
      rawDb
        .prepare(
          `INSERT INTO fts_entries (entity_type, entity_id, board_id, title, body, tags)
           VALUES ('card', ?, ?, 'StaleArchivedTarget note', 'Stale archived body', '')`,
        )
        .run(archivedCard.id, boardId);
      rawDb
        .prepare(
          "INSERT OR REPLACE INTO store_meta (key, value) VALUES ('schema_version', '4')",
        )
        .run();
    } finally {
      rawDb.close();
    }

    // Reopen -> v4 -> v5 migration must rebuild fts_entries cleanly
    const migratedRepo = new SqliteRepository(tempDir);
    try {
      const staleHits = await migratedRepo.searchFts(
        undefined,
        "StaleArchivedTarget",
      );
      expect(staleHits).toHaveLength(0);

      const activeHits = await migratedRepo.searchFts(
        undefined,
        "ActiveRebuildTarget",
      );
      expect(activeHits).toHaveLength(1);
      expect(activeHits[0]?.entityId).toBe(activeCard.id);

      const decisionHits = await migratedRepo.searchFts(
        undefined,
        "DecisionRebuildTarget",
      );
      expect(decisionHits).toHaveLength(1);
      expect(decisionHits[0]?.entityId).toBe(seededDecisionId);

      const messageHits = await migratedRepo.searchFts(
        undefined,
        "MessageRebuildTarget",
      );
      expect(messageHits).toHaveLength(1);
      expect(messageHits[0]?.entityId).toBe(seededMessageId);

      // Corrupt fts_entries manually and verify explicit rebuildFtsIndex() repairs all entity types
      const db2 = new DatabaseSync(dbPath);
      try {
        db2.exec("DELETE FROM fts_entries;");
      } finally {
        db2.close();
      }
      expect(
        await migratedRepo.searchFts(undefined, "ActiveRebuildTarget"),
      ).toHaveLength(0);

      await migratedRepo.rebuildFtsIndex();
      const repairedHits = await migratedRepo.searchFts(
        undefined,
        "ActiveRebuildTarget",
      );
      expect(repairedHits).toHaveLength(1);
      expect(repairedHits[0]?.entityId).toBe(activeCard.id);
      expect(
        (await migratedRepo.searchFts(undefined, "DecisionRebuildTarget"))[0]
          ?.entityId,
      ).toBe(seededDecisionId);
      expect(
        (await migratedRepo.searchFts(undefined, "MessageRebuildTarget"))[0]
          ?.entityId,
      ).toBe(seededMessageId);
    } finally {
      migratedRepo.close();
    }
  });

  it("meets SQLite read, write, FTS5, and in-memory search performance bounds on realistic board sizes", async () => {
    const repo = new SqliteRepository(tempDir);
    const now = new Date().toISOString();

    try {
      // Warm up SQLite initialization and construct fixtures before timing persistence
      const initialStore = await repo.read();
      const initialBoard = repo.resolveBoard(initialStore, undefined);
      const defaultColId = initialBoard.columns[0]!.id;
      const cardsFixture = Array.from({ length: 150 }, (_, i) =>
        ProjectCardSchema.parse({
          id: `KBG-${100 + i}`,
          type: i % 3 === 0 ? "note" : "task",
          columnId: defaultColId,
          order: i + 10,
          title: `PerfCard ${i} authentication latency check`,
          description: `Detailed benchmark payload for card ${i} covering sqlite wal and indexing.`,
          priority: "medium",
          tags: ["perf", i % 2 === 0 ? "backend" : "frontend"],
          category: "architecture",
          pinned: i === 0,
          taskStatus: "todo",
          createdAt: now,
          updatedAt: now,
        }),
      );
      const decisionsFixture = Array.from({ length: 40 }, (_, i) =>
        DecisionSchema.parse({
          id: `dec-perf-${i}`,
          projectId: initialBoard.id,
          title: `PerfDecision ${i} SQLite WAL concurrency`,
          description: `Decision ${i} rationale for benchmark.`,
          rationale: "Predictable single-file persistence",
          category: "architecture",
          status: "approved",
          proposedBy: "agent",
          approvedBy: "user",
          tags: ["sqlite", "perf"],
          createdAt: now,
          updatedAt: now,
        }),
      );
      const messagesFixture = Array.from({ length: 100 }, (_, i) =>
        MessageSchema.parse({
          id: `msg-perf-${i}`,
          projectId: initialBoard.id,
          conversationId: "conv-perf",
          authorType: i % 2 === 0 ? "user" : "agent",
          content: `Benchmark conversation message ${i} discussing authentication.`,
          createdAt: now,
        }),
      );

      const writeStart = performance.now();
      await repo.update((data) => {
        const board = repo.resolveBoard(data, undefined);
        board.cards.push(...cardsFixture);
        board.decisions.push(...decisionsFixture);
        board.messages.push(...messagesFixture);
        return { changed: true, value: undefined };
      });
      const writeMs = performance.now() - writeStart;

      const readStart = performance.now();
      const store = await repo.read();
      const readMs = performance.now() - readStart;

      const ftsStart = performance.now();
      const ftsHits = await repo.searchFts(undefined, "authentication", 25);
      const ftsMs = performance.now() - ftsStart;

      const board = repo.resolveBoard(store, undefined);
      const memStart = performance.now();
      const memHits = searchBoardKnowledge(board, {
        query: "authentication",
        includeMessages: true,
        limit: 25,
      });
      const memMs = performance.now() - memStart;

      expect(ftsHits.length).toBeGreaterThan(0);
      expect(memHits.cards.length).toBeGreaterThan(0);
      expect(writeMs).toBeLessThan(2000);
      expect(readMs).toBeLessThan(1000);
      expect(ftsMs).toBeLessThan(500);
      expect(memMs).toBeLessThan(200);
    } finally {
      repo.close();
    }
  });
});
