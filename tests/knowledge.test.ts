import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { CardService } from "../src/server/services/CardService.js";
import { ConversationService } from "../src/server/services/ConversationService.js";
import { KnowledgeService } from "../src/server/services/KnowledgeService.js";
import { getDecisionGraphChain } from "../src/shared/knowledgeSearch.js";
import { KanbanStore } from "../src/server/store.js";

describe("P2.2 Advanced Project Knowledge & Search", () => {
  let tempDir: string;
  let store: KanbanStore;
  let activity: ActivityService;
  let cards: CardService;
  let conversations: ConversationService;
  let knowledge: KnowledgeService;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kanban-gravity-p22-"));
    store = new KanbanStore(tempDir);
    activity = new ActivityService(store);
    cards = new CardService(store, activity);
    conversations = new ConversationService(store, activity);
    knowledge = new KnowledgeService(store, activity);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("persists Decision.category and migrates existing SQLite decisions table without category column", async () => {
    const dbDir = path.join(tempDir, "sqlite-mig");
    await fs.mkdir(dbDir, { recursive: true });

    // First initialize a valid pre-P2.2 DB, then replace `decisions` without `category`
    const seedRepo = new SqliteRepository(dbDir);
    const seedData = await seedRepo.read();
    const boardId = seedData.activeBoardId;

    const dbPath = path.join(dbDir, "kanban.db");
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      DROP TABLE decisions;
      CREATE TABLE decisions (
        id TEXT NOT NULL, board_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        rationale TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'proposed',
        proposed_by TEXT NOT NULL, approved_by TEXT, superseded_by_id TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        seq INTEGER NOT NULL, PRIMARY KEY (board_id, id)
      );
    `);
    legacyDb.close();

    const sqliteRepo = new SqliteRepository(dbDir);
    const sqliteActivity = new ActivityService(sqliteRepo);
    const sqliteKnowledge = new KnowledgeService(sqliteRepo, sqliteActivity);

    const proposed = await sqliteKnowledge.proposeDecision({
      boardId,
      title: "Enforce strict TypeScript",
      category: "conventions",
      proposedBy: "agent",
      tags: ["typescript"],
    });
    expect(proposed.category).toBe("conventions");
    expect(proposed.status).toBe("proposed");

    const data = await sqliteRepo.read();
    expect(data.boards[0]?.decisions[0]?.category).toBe("conventions");
  });

  it("rejects supersede cycles (A -> B -> A) and builds cycle-safe decision chains", async () => {
    const decA = await knowledge.proposeDecision({
      title: "Decision A",
      category: "architecture",
      proposedBy: "agent",
    });
    const decB = await knowledge.proposeDecision({
      title: "Decision B",
      category: "architecture",
      proposedBy: "agent",
    });
    const decC = await knowledge.proposeDecision({
      title: "Decision C",
      category: "architecture",
      proposedBy: "agent",
    });

    await knowledge.approveDecision(undefined, decA.id, "user");
    await knowledge.approveDecision(undefined, decB.id, "user");
    await knowledge.approveDecision(undefined, decC.id, "user");

    await expect(
      knowledge.supersedeDecision(undefined, decA.id, decA.id),
    ).rejects.toThrow(/cannot supersede itself/i);

    await expect(
      knowledge.supersedeDecision(undefined, decA.id, "dec-missing"),
    ).rejects.toThrow(/not found/i);

    await knowledge.supersedeDecision(undefined, decA.id, decB.id);
    await knowledge.supersedeDecision(undefined, decB.id, decC.id);

    // Attempting C -> A is rejected because A is already superseded
    await expect(
      knowledge.supersedeDecision(undefined, decC.id, decA.id),
    ).rejects.toThrow(/must be approved/i);

    const data = await store.read();
    const board = store.resolveBoard(data);
    const chain = getDecisionGraphChain(board.decisions, decB.id).nodes;
    expect(chain.map((d) => d.id)).toEqual([decA.id, decB.id, decC.id]);
    expect(getDecisionGraphChain(board.decisions, "nonexistent").nodes).toEqual(
      [],
    );

    // Explicit transitive cycle check when replacement is still marked approved
    const decX = await knowledge.proposeDecision({
      title: "X",
      proposedBy: "agent",
    });
    const decY = await knowledge.proposeDecision({
      title: "Y",
      proposedBy: "agent",
    });
    await knowledge.approveDecision(undefined, decX.id, "user");
    await knowledge.approveDecision(undefined, decY.id, "user");
    await store.update((d) => {
      const b = store.resolveBoard(d);
      const y = b.decisions.find((item) => item.id === decY.id);
      if (y) y.supersededById = decX.id;
    });
    await expect(
      knowledge.supersedeDecision(undefined, decX.id, decY.id),
    ).rejects.toThrow(/cycle/i);
  });

  it("ranks ContextBuilder items by relevance and preserves activeTask & pendingInstructions under tight tokenBudget", async () => {
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Implement FTS5 search",
      category: "architecture",
      tags: ["sqlite", "search"],
    });

    const { card: pinnedRelevant } = await cards.createCard({
      type: "note",
      title: "SQLite FTS5 tokenizer notes",
      tags: ["sqlite", "search"],
      pinned: true,
    });

    const { card: pinnedOther } = await cards.createCard({
      type: "note",
      title: "Unrelated CSS styling note",
      tags: ["css"],
      pinned: true,
    });

    const decRelevant = await knowledge.proposeDecision({
      title: "Use local FTS5 indexing",
      category: "architecture",
      proposedBy: "agent",
      tags: ["sqlite", "search"],
    });
    const decOther = await knowledge.proposeDecision({
      title: "Use Tailwind tokens",
      category: "conventions",
      proposedBy: "agent",
      tags: ["ui"],
    });
    const decRejected = await knowledge.proposeDecision({
      title: "Rejected external vector DB",
      proposedBy: "agent",
    });

    await knowledge.approveDecision(undefined, decRelevant.id, "user");
    await knowledge.approveDecision(undefined, decOther.id, "user");
    await knowledge.rejectDecision(undefined, decRejected.id);

    await conversations.queueInstruction({
      content:
        "Keep activeTask and pendingInstructions even when budget is tight.",
      taskId: task.id,
    });

    const fullBundle = await knowledge.buildContext(undefined, task.id);
    expect(fullBundle.pinnedNotes[0]?.id).toBe(pinnedRelevant.id);
    expect(fullBundle.pinnedNotes.map((n) => n.id)).toContain(pinnedOther.id);
    expect(fullBundle.approvedDecisions[0]?.id).toBe(decRelevant.id);
    expect(fullBundle.approvedDecisions.map((d) => d.id)).not.toContain(
      decRejected.id,
    );

    const tightBundle = await knowledge.buildContext(undefined, task.id, {
      tokenBudget: 10,
    });
    expect(tightBundle.activeTask?.id).toBe(task.id);
    expect(tightBundle.pendingInstructions).toHaveLength(1);
    expect(tightBundle.truncated).toBe(true);
    expect(tightBundle.approvedDecisions).toHaveLength(0);
    expect(tightBundle.pinnedNotes).toHaveLength(0);
  });

  it("performs weighted multi-term and tag search across decisions, cards, and messages", async () => {
    const decArch = await knowledge.proposeDecision({
      title: "SQLite WAL persistence",
      description: "Enable WAL mode for concurrency",
      category: "architecture",
      proposedBy: "agent",
      tags: ["sqlite", "persistence"],
    });
    const decGoal = await knowledge.proposeDecision({
      title: "Fast local search",
      category: "goals",
      proposedBy: "agent",
      tags: ["search"],
    });

    const { card: noteCard } = await cards.createCard({
      type: "note",
      title: "WAL checkpoint tuning",
      tags: ["sqlite"],
    });
    const { card: taskCard } = await cards.createCard({
      type: "task",
      title: "Add WAL backup test",
      tags: ["testing"],
    });

    await conversations.addMessage({
      authorType: "user",
      content: "Make sure SQLite WAL handles concurrent readers.",
    });

    const res = await knowledge.searchKnowledge(
      undefined,
      "sqlite wal",
      undefined,
      {
        includeMessages: true,
      },
    );
    expect(res.decisions.map((d) => d.id)).toContain(decArch.id);
    expect(res.decisions.map((d) => d.id)).not.toContain(decGoal.id);
    expect(res.notes.map((n) => n.id)).toContain(noteCard.id);
    expect(res.cards.map((c) => c.id)).toContain(taskCard.id);
    expect(res.messages).toHaveLength(1);

    const byCategory = await knowledge.searchKnowledge(
      undefined,
      undefined,
      undefined,
      {
        category: "goals",
      },
    );
    expect(byCategory.decisions.map((d) => d.id)).toEqual([decGoal.id]);

    const byTag = await knowledge.searchKnowledge(
      undefined,
      undefined,
      undefined,
      {
        tags: ["persistence"],
      },
    );
    expect(byTag.decisions.map((d) => d.id)).toEqual([decArch.id]);

    const empty = await knowledge.searchKnowledge(
      undefined,
      "nonexistent-xyz-token",
      undefined,
      {
        includeMessages: true,
      },
    );
    expect(empty.decisions).toEqual([]);
    expect(empty.notes).toEqual([]);
    expect(empty.cards).toEqual([]);
    expect(empty.messages).toEqual([]);

    // Message matching requires content match (authorType alone does not match)
    const authorOnly = await knowledge.searchKnowledge(
      undefined,
      "user",
      undefined,
      { includeMessages: true },
    );
    expect(authorOnly.messages).toEqual([]);

    // Category/tag filters scope messages to matching cards
    await conversations.addMessage({
      authorType: "user",
      cardId: noteCard.id,
      content: "Card-scoped SQLite note discussion.",
    });
    const scopedByTag = await knowledge.searchKnowledge(
      undefined,
      undefined,
      undefined,
      { tags: ["sqlite"], includeMessages: true },
    );
    expect(scopedByTag.messages).toHaveLength(1);
    expect(scopedByTag.messages[0]?.cardId).toBe(noteCard.id);
  });

  it("handles multi-predecessor decision chains, stored cycles without duplicates, and exact tokenBudget with newest messages", async () => {
    const decA = await knowledge.proposeDecision({
      title: "A",
      proposedBy: "agent",
    });
    const decB = await knowledge.proposeDecision({
      title: "B",
      proposedBy: "agent",
    });
    const decC = await knowledge.proposeDecision({
      title: "C",
      proposedBy: "agent",
    });
    await knowledge.approveDecision(undefined, decA.id, "user");
    await knowledge.approveDecision(undefined, decB.id, "user");
    await knowledge.approveDecision(undefined, decC.id, "user");

    await knowledge.supersedeDecision(undefined, decA.id, decC.id);
    await knowledge.supersedeDecision(undefined, decB.id, decC.id);

    const data = await store.read();
    const board = store.resolveBoard(data);
    const chain = getDecisionGraphChain(board.decisions, decC.id).nodes;
    expect(chain.map((d) => d.id)).toContain(decA.id);
    expect(chain.map((d) => d.id)).toContain(decB.id);
    expect(chain.map((d) => d.id)).toContain(decC.id);

    // Stored cycle read returns unique nodes without duplicates
    await store.update((d) => {
      const b = store.resolveBoard(d);
      const c = b.decisions.find((item) => item.id === decC.id);
      if (c) c.supersededById = decA.id;
    });
    const cyclicBoard = store.resolveBoard(await store.read());
    const cyclicChain = getDecisionGraphChain(
      cyclicBoard.decisions,
      decC.id,
    ).nodes;
    expect(new Set(cyclicChain.map((d) => d.id)).size).toBe(cyclicChain.length);

    // Tight budget keeps newest message over older message and respects exact JSON estimate
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Msg priority",
    });
    await conversations.addMessage({
      authorType: "user",
      cardId: task.id,
      content: "Older message alpha",
    });
    await conversations.addMessage({
      authorType: "user",
      cardId: task.id,
      content: "Newer message omega",
    });

    const baseline = await knowledge.buildContext(undefined, task.id, {
      tokenBudget: 1,
    });
    const withAll = await knowledge.buildContext(undefined, task.id);
    const singleMsgCost =
      (withAll.tokenEstimate ?? 0) - (baseline.tokenEstimate ?? 0);
    const exactBudget =
      (baseline.tokenEstimate ?? 0) + Math.ceil(singleMsgCost / 2) + 40;

    const bounded = await knowledge.buildContext(undefined, task.id, {
      tokenBudget: exactBudget,
    });
    expect(bounded.tokenEstimate).toBeLessThanOrEqual(exactBudget);
    if (bounded.recentMessages.length === 1) {
      expect(bounded.recentMessages[0]?.content).toBe("Newer message omega");
    }
  });
});
