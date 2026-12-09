import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createKanbanMcpServer } from "../src/server/mcp.js";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { KanbanStoreError } from "../src/server/storageUtils.js";
import { KanbanViewPayloadSchema } from "../src/shared/types.js";

async function createConnectedPair(dataDir: string) {
  const store = new SqliteRepository(dataDir);
  const server = createKanbanMcpServer({
    store,
    resolveAppHtml: async () =>
      "<!DOCTYPE html><html><body>Kanban Acceptance UI</body></html>",
  });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "acceptance-client", version: "1.0.0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return {
    store,
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe("Kanban Gravity V1 Acceptance Tests (A–I)", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-acceptance-"),
    );
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("Test A — Idea capture survives plugin restart", async () => {
    const session1 = await createConnectedPair(tempDir);
    const created = await session1.client.callTool({
      name: "kanban_create_card",
      arguments: {
        type: "idea",
        title: "Offline sync queue",
        description: "Buffer mutations when host is disconnected",
        tags: ["sync", "v1"],
      },
    });
    expect(created.isError).not.toBe(true);
    const view1 = KanbanViewPayloadSchema.parse(created.structuredContent);
    const idea = view1.board.cards.find(
      (c) => c.title === "Offline sync queue",
    );
    expect(idea).toBeDefined();
    await session1.close();

    // Simulate plugin restart with a brand-new KanbanStore & McpServer instance
    const session2 = await createConnectedPair(tempDir);
    const fetched = await session2.client.callTool({
      name: "card_get",
      arguments: { cardId: idea!.id },
    });
    expect(fetched.isError).not.toBe(true);
    const fetchedCard = (
      fetched.structuredContent as {
        card: { id: string; type: string; ideaStatus: string; title: string };
      }
    ).card;
    expect(fetchedCard).toMatchObject({
      id: idea!.id,
      type: "idea",
      ideaStatus: "inbox",
      title: "Offline sync queue",
    });
    await session2.close();
  });

  it("Test B — Idea conversion creates multiple tasks and preserves the original idea", async () => {
    const { client, close } = await createConnectedPair(tempDir);
    try {
      const created = await client.callTool({
        name: "kanban_create_card",
        arguments: {
          type: "idea",
          title: "Plugin telemetry",
          description: "Track local-only execution metrics",
          notes: "Keep 100% local",
        },
      });
      const ideaId = KanbanViewPayloadSchema.parse(
        created.structuredContent,
      ).board.cards.find((c) => c.title === "Plugin telemetry")!.id;

      const converted = await client.callTool({
        name: "card_convert",
        arguments: {
          ideaId,
          tasks: [
            { title: "Add metrics schema", priority: "high" },
            { title: "Render metrics in Overview", priority: "medium" },
          ],
        },
      });
      expect(converted.isError).not.toBe(true);
      const tasks = (
        converted.structuredContent as {
          tasks: Array<{ id: string; type: string; linkedCardIds: string[] }>;
        }
      ).tasks;
      expect(tasks).toHaveLength(2);
      expect(tasks.every((t) => t.type === "task")).toBe(true);
      expect(tasks.every((t) => t.linkedCardIds.includes(ideaId))).toBe(true);

      const originalIdeaRes = await client.callTool({
        name: "card_get",
        arguments: { cardId: ideaId },
      });
      const originalIdea = (
        originalIdeaRes.structuredContent as {
          card: {
            id: string;
            type: string;
            ideaStatus: string;
            title: string;
            notes: string;
            linkedCardIds: string[];
          };
        }
      ).card;
      expect(originalIdea).toMatchObject({
        id: ideaId,
        type: "idea",
        ideaStatus: "converted",
        title: "Plugin telemetry",
        notes: "Keep 100% local",
      });
      expect(originalIdea.linkedCardIds).toEqual(
        expect.arrayContaining(tasks.map((t) => t.id)),
      );
    } finally {
      await close();
    }
  });

  it("Test C — Note create, search, pin, archive, retrieve, and restore", async () => {
    const { client, close } = await createConnectedPair(tempDir);
    try {
      const created = await client.callTool({
        name: "kanban_create_card",
        arguments: {
          type: "note",
          title: "Atomic write invariant",
          description: "Always fsync temp file before rename",
          tags: ["storage"],
        },
      });
      const noteId = KanbanViewPayloadSchema.parse(
        created.structuredContent,
      ).board.cards.find((c) => c.title === "Atomic write invariant")!.id;

      const pinned = await client.callTool({
        name: "kanban_update_card",
        arguments: { cardId: noteId, pinned: true },
      });
      expect(pinned.isError).not.toBe(true);

      const searchPinned = await client.callTool({
        name: "card_search",
        arguments: { type: "note", pinnedOnly: true, query: "Atomic" },
      });
      expect(
        (searchPinned.structuredContent as { cards: Array<{ id: string }> })
          .cards,
      ).toHaveLength(1);

      const archived = await client.callTool({
        name: "card_archive",
        arguments: { cardId: noteId },
      });
      expect(archived.isError).not.toBe(true);

      const searchActive = await client.callTool({
        name: "card_search",
        arguments: { type: "note", query: "Atomic" },
      });
      expect(
        (searchActive.structuredContent as { cards: Array<{ id: string }> })
          .cards,
      ).toHaveLength(0);

      const searchWithArchived = await client.callTool({
        name: "card_search",
        arguments: { type: "note", query: "Atomic", includeArchived: true },
      });
      expect(
        (
          searchWithArchived.structuredContent as {
            cards: Array<{ id: string; archivedAt: string | null }>;
          }
        ).cards[0]?.archivedAt,
      ).not.toBeNull();

      const restored = await client.callTool({
        name: "kanban_update_card",
        arguments: { cardId: noteId, restore: true },
      });
      expect(restored.isError).not.toBe(true);
      const restoredCard = KanbanViewPayloadSchema.parse(
        restored.structuredContent,
      ).board.cards.find((c) => c.id === noteId);
      expect(restoredCard?.archivedAt).toBeNull();
      expect(restoredCard?.noteStatus).toBe("active");
    } finally {
      await close();
    }
  });

  it("Test D — General conversation and task-scoped conversations stay strictly separated", async () => {
    const { client, close } = await createConnectedPair(tempDir);
    try {
      const t1Res = await client.callTool({
        name: "kanban_create_card",
        arguments: { type: "task", title: "Task One" },
      });
      const t2Res = await client.callTool({
        name: "kanban_create_card",
        arguments: { type: "task", title: "Task Two" },
      });
      const t1Id = KanbanViewPayloadSchema.parse(
        t1Res.structuredContent,
      ).board.cards.find((c) => c.title === "Task One")!.id;
      const t2Id = KanbanViewPayloadSchema.parse(
        t2Res.structuredContent,
      ).board.cards.find((c) => c.title === "Task Two")!.id;

      await client.callTool({
        name: "conversation_add_message",
        arguments: {
          cardId: null,
          conversationId: "project:general",
          authorType: "user",
          content: "General architecture note",
        },
      });
      await client.callTool({
        name: "conversation_add_message",
        arguments: {
          cardId: t1Id,
          conversationId: `card:${t1Id}`,
          authorType: "user",
          content: "Task one detail",
        },
      });
      await client.callTool({
        name: "conversation_add_message",
        arguments: {
          cardId: t2Id,
          conversationId: `card:${t2Id}`,
          authorType: "agent",
          content: "Task two detail",
        },
      });

      const general = await client.callTool({
        name: "conversation_get",
        arguments: { conversationId: "project:general" },
      });
      const generalMsgs = (
        general.structuredContent as {
          messages: Array<{ content: string; cardId: string | null }>;
        }
      ).messages;
      expect(generalMsgs).toHaveLength(1);
      expect(generalMsgs[0]).toMatchObject({
        content: "General architecture note",
        cardId: null,
      });

      const task1Conv = await client.callTool({
        name: "conversation_get",
        arguments: { cardId: t1Id },
      });
      const t1Msgs = (
        task1Conv.structuredContent as {
          messages: Array<{ content: string; cardId: string | null }>;
        }
      ).messages;
      expect(t1Msgs).toHaveLength(1);
      expect(t1Msgs[0]).toMatchObject({
        content: "Task one detail",
        cardId: t1Id,
      });
    } finally {
      await close();
    }
  });

  it("Test E — Instruction lifecycle, retries, includeDelivered=false, and idempotent ack", async () => {
    const { client, close } = await createConnectedPair(tempDir);
    try {
      const queued = await client.callTool({
        name: "instruction_queue",
        arguments: { content: "Implement unit tests" },
      });
      const insId = (
        queued.structuredContent as { instruction: { id: string } }
      ).instruction.id;

      await client.callTool({
        name: "instruction_fail",
        arguments: { instructionId: insId, error: "Host offline #1" },
      });
      const failed2 = await client.callTool({
        name: "instruction_fail",
        arguments: { instructionId: insId, error: "Host offline #2" },
      });
      expect(
        (
          failed2.structuredContent as {
            instruction: { status: string; retryCount: number };
          }
        ).instruction,
      ).toMatchObject({ status: "failed", retryCount: 2 });

      await client.callTool({
        name: "instruction_mark_delivered",
        arguments: { instructionId: insId },
      });

      const pendingExcludingDelivered = await client.callTool({
        name: "instruction_get_pending",
        arguments: { includeDelivered: false },
      });
      expect(
        (
          pendingExcludingDelivered.structuredContent as {
            instructions: Array<{ id: string }>;
          }
        ).instructions,
      ).toHaveLength(0);

      const ack1 = await client.callTool({
        name: "instruction_acknowledge",
        arguments: { instructionId: insId },
      });
      const ack1Time = (
        ack1.structuredContent as {
          instruction: { acknowledgedAt: string; status: string };
        }
      ).instruction.acknowledgedAt;

      // Double-ack is idempotent
      const ack2 = await client.callTool({
        name: "instruction_acknowledge",
        arguments: { instructionId: insId },
      });
      expect(
        (
          ack2.structuredContent as {
            instruction: { acknowledgedAt: string; status: string };
          }
        ).instruction,
      ).toMatchObject({ status: "acknowledged", acknowledgedAt: ack1Time });

      // Cannot regress acknowledged instruction to delivered or failed
      const regressDeliver = await client.callTool({
        name: "instruction_mark_delivered",
        arguments: { instructionId: insId },
      });
      expect(regressDeliver.isError).toBe(true);

      const regressFail = await client.callTool({
        name: "instruction_fail",
        arguments: { instructionId: insId, error: "Should fail" },
      });
      expect(regressFail.isError).toBe(true);
    } finally {
      await close();
    }
  });

  it("Test F — Agent Run enforces task-only, blocks model self-approval, and keeps taskStatus independent", async () => {
    const { client, close } = await createConnectedPair(tempDir);
    try {
      const ideaRes = await client.callTool({
        name: "kanban_create_card",
        arguments: { type: "idea", title: "Idea not a task" },
      });
      const ideaId = KanbanViewPayloadSchema.parse(
        ideaRes.structuredContent,
      ).board.cards.find((c) => c.title === "Idea not a task")!.id;

      const startOnIdea = await client.callTool({
        name: "agent_start_run",
        arguments: { taskId: ideaId },
      });
      expect(startOnIdea.isError).toBe(true);

      const taskRes = await client.callTool({
        name: "kanban_create_card",
        arguments: { type: "task", title: "Real executable task" },
      });
      const taskId = KanbanViewPayloadSchema.parse(
        taskRes.structuredContent,
      ).board.cards.find((c) => c.title === "Real executable task")!.id;

      const started = await client.callTool({
        name: "agent_start_run",
        arguments: { taskId, summary: "Running task" },
      });
      expect(started.isError).not.toBe(true);
      const runId = (started.structuredContent as { run: { id: string } }).run
        .id;

      // Model cannot self-approve via agent_update_run
      const selfApprove = await client.callTool({
        name: "agent_update_run",
        arguments: { runId, status: "approved" },
      });
      expect(selfApprove.isError).toBe(true);

      // Cannot approve before awaiting_review
      const prematureApprove = await client.callTool({
        name: "agent_approve_run",
        arguments: { runId },
      });
      expect(prematureApprove.isError).toBe(true);

      const completed = await client.callTool({
        name: "agent_complete_run",
        arguments: { runId, summary: "Ready for review" },
      });
      expect(
        (completed.structuredContent as { run: { status: string } }).run.status,
      ).toBe("awaiting_review");

      // Task advances to Test (review) but remains independent of done/approved
      const taskAfterComplete = await client.callTool({
        name: "card_get",
        arguments: { cardId: taskId },
      });
      const cardAfterComplete = (
        taskAfterComplete.structuredContent as {
          card: { columnId: string; taskStatus: string };
        }
      ).card;
      expect(cardAfterComplete.columnId).toBe("test");
      expect(cardAfterComplete.taskStatus).toBe("review");
      expect(cardAfterComplete.taskStatus).not.toBe("done");

      const approved = await client.callTool({
        name: "agent_approve_run",
        arguments: { runId },
      });
      expect(
        (approved.structuredContent as { run: { status: string } }).run.status,
      ).toBe("approved");
    } finally {
      await close();
    }
  });

  it("Test G — Decision stays proposed until explicitly approved or rejected", async () => {
    const { client, close } = await createConnectedPair(tempDir);
    try {
      const dec1 = await client.callTool({
        name: "knowledge_propose_decision",
        arguments: { title: "Keep JSON V2", proposedBy: "agent" },
      });
      const d1 = (
        dec1.structuredContent as {
          decision: { id: string; status: string; approvedBy: string | null };
        }
      ).decision;
      expect(d1.status).toBe("proposed");
      expect(d1.approvedBy).toBeNull();

      const dec2 = await client.callTool({
        name: "knowledge_propose_decision",
        arguments: { title: "Add lockfile", proposedBy: "agent" },
      });
      const d2Id = (dec2.structuredContent as { decision: { id: string } })
        .decision.id;

      await client.callTool({
        name: "knowledge_approve_decision",
        arguments: { decisionId: d1.id, approvedBy: "user" },
      });

      // Cannot supersede with a proposed decision
      const badSupersede = await client.callTool({
        name: "knowledge_supersede_decision",
        arguments: { decisionId: d1.id, supersededById: d2Id },
      });
      expect(badSupersede.isError).toBe(true);

      await client.callTool({
        name: "knowledge_approve_decision",
        arguments: { decisionId: d2Id, approvedBy: "user" },
      });
      const goodSupersede = await client.callTool({
        name: "knowledge_supersede_decision",
        arguments: { decisionId: d1.id, supersededById: d2Id },
      });
      expect(goodSupersede.isError).not.toBe(true);
    } finally {
      await close();
    }
  });

  it("Test H — Security: cross-board isolation, malformed params, shell injection, and read-only board switch", async () => {
    const { store, client, close } = await createConnectedPair(tempDir);
    const workspaceDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-ws-sec-"),
    );
    try {
      const boardARes = await client.callTool({
        name: "kanban_get_board",
        arguments: {},
      });
      const boardA = KanbanViewPayloadSchema.parse(
        boardARes.structuredContent,
      ).board;

      const boardBRes = await client.callTool({
        name: "kanban_create_board",
        arguments: { name: "Board B", keyPrefix: "BRDB" },
      });
      const boardB = KanbanViewPayloadSchema.parse(
        boardBRes.structuredContent,
      ).board;

      // open_kanban on boardA should NOT overwrite activeBoardId (which is boardB)
      await client.callTool({
        name: "open_kanban",
        arguments: { boardId: boardA.id },
      });
      const persisted = await store.read();
      expect(persisted.activeBoardId).toBe(boardB.id);

      // Create a task in boardA, then attempt cross-board access from boardB
      const taskARes = await client.callTool({
        name: "kanban_create_card",
        arguments: {
          boardId: boardA.id,
          type: "task",
          title: "$(touch pwned) `id`; echo INJECTED",
          description: "'; rm -rf /tmp/nonexistent #",
        },
      });
      const taskAId = KanbanViewPayloadSchema.parse(
        taskARes.structuredContent,
      ).board.cards.find((c) => c.title.includes("pwned"))!.id;

      const crossGet = await client.callTool({
        name: "card_get",
        arguments: { boardId: boardB.id, cardId: taskAId },
      });
      expect(crossGet.isError).toBe(true);

      const crossRun = await client.callTool({
        name: "agent_start_run",
        arguments: { boardId: boardB.id, taskId: taskAId },
      });
      expect(crossRun.isError).toBe(true);

      // Malformed params
      const emptyTitle = await client.callTool({
        name: "kanban_create_card",
        arguments: { boardId: boardA.id, title: "   " },
      });
      expect(emptyTitle.isError).toBe(true);

      // Shell injection test: card title contains $(touch pwned)
      await client.callTool({
        name: "kanban_update_board",
        arguments: { boardId: boardA.id, workspacePath: workspaceDir },
      });
      const cols = boardA.columns.map((c, idx) =>
        idx === 0
          ? {
              ...c,
              action: {
                kind: "shell_command" as const,
                label: "Print safe env",
                command: 'printf "%s" "$KANBAN_CARD_TITLE"',
                timeoutMs: 5000,
              },
            }
          : c,
      );
      await client.callTool({
        name: "kanban_save_columns",
        arguments: { boardId: boardA.id, columns: cols },
      });

      const shellRes = await client.callTool({
        name: "kanban_run_shell_action",
        arguments: { boardId: boardA.id, cardId: taskAId },
      });
      expect(shellRes.isError).not.toBe(true);
      const lastRun = (
        shellRes.structuredContent as { lastRun: { output: string } }
      ).lastRun;
      expect(lastRun.output).toBe("$(touch pwned) `id`; echo INJECTED");
      await expect(
        fs.access(path.join(workspaceDir, "pwned")),
      ).rejects.toThrow();
    } finally {
      await close();
      await fs.rm(workspaceDir, { recursive: true, force: true });
    }
  });

  it("Test I — V1 to V2 migration preserves data, creates idempotent backup, and rejects corrupt JSON", async () => {
    const now = "2026-12-01T10:00:00.000Z";
    const v1Data = {
      version: 1,
      activeBoardId: "board-v1",
      boards: [
        {
          id: "board-v1",
          name: "Legacy V1",
          description: "Migrated board",
          workspacePath: "/tmp/legacy",
          keyPrefix: "LEG",
          nextCardNumber: 3,
          columns: [
            {
              id: "backlog",
              title: "Backlog",
              color: "slate",
              order: 0,
              wipLimit: 5,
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
              id: "LEG-1",
              columnId: "backlog",
              order: 0,
              title: "Legacy backlog task",
              description: "Desc 1",
              priority: "high",
              tags: ["v1"],
              linkedFiles: ["src/index.ts"],
              checklist: [{ id: "chk-1", text: "Check", done: true }],
              notes: "Important note",
              createdAt: now,
              updatedAt: now,
            },
            {
              id: "LEG-2",
              columnId: "complete",
              order: 0,
              title: "Legacy done task",
              description: "",
              priority: "low",
              tags: [],
              linkedFiles: [],
              checklist: [],
              notes: "",
              createdAt: now,
              updatedAt: now,
            },
          ],
          actionHistory: [
            {
              id: "run-v1",
              cardId: "LEG-1",
              columnId: "backlog",
              columnTitle: "Backlog",
              actionKind: "shell_command",
              actionLabel: "Test",
              status: "success",
              summary: "ok",
              output: "passed",
              exitCode: 0,
              conversationId: null,
              executedAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        },
      ],
    };

    await fs.writeFile(
      path.join(tempDir, "boards.json"),
      JSON.stringify(v1Data, null, 2),
      "utf8",
    );

    const store = new SqliteRepository(tempDir);
    const migrated = await store.read();
    store.close();
    expect(migrated.version).toBe(2);
    expect(migrated.boards[0]?.cards[0]).toMatchObject({
      id: "LEG-1",
      type: "task",
      taskStatus: "todo",
      notes: "Important note",
      linkedFiles: ["src/index.ts"],
    });
    expect(migrated.boards[0]?.cards[1]).toMatchObject({
      id: "LEG-2",
      type: "task",
      taskStatus: "done",
    });
    expect(migrated.boards[0]?.actionHistory).toHaveLength(1);

    const bakRaw = await fs.readFile(
      path.join(tempDir, "boards.v1.bak.json"),
      "utf8",
    );
    expect(JSON.parse(bakRaw).version).toBe(1);

    // Corrupt JSON test in a separate directory
    const corruptDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-corrupt-"),
    );
    try {
      await fs.writeFile(
        path.join(corruptDir, "boards.json"),
        "{not-valid-json",
        "utf8",
      );
      const corruptStore = new SqliteRepository(corruptDir);
      await expect(corruptStore.read()).rejects.toThrow(KanbanStoreError);
      corruptStore.close();
      const rawAfter = await fs.readFile(
        path.join(corruptDir, "boards.json"),
        "utf8",
      );
      expect(rawAfter).toBe("{not-valid-json");
    } finally {
      await fs.rm(corruptDir, { recursive: true, force: true });
    }
  });

  it("Test J — Autonomous Agent Workflow Loop (DDD-49): context, queued->running dedup, decision, complete, HITL", async () => {
    const { client, close } = await createConnectedPair(tempDir);
    try {
      // Create a task in Plan
      const createRes = await client.callTool({
        name: "kanban_create_card",
        arguments: {
          type: "task",
          title: "Autonomous workflow task",
          columnId: "plan",
        },
      });
      const task = KanbanViewPayloadSchema.parse(
        createRes.structuredContent,
      ).board.cards.find((c) => c.title === "Autonomous workflow task")!;

      // Queue a user instruction for the task
      const queueInsRes = await client.callTool({
        name: "instruction_queue",
        arguments: {
          taskId: task.id,
          content: "Use strict TypeScript and add tests.",
        },
      });
      const insId = (
        queueInsRes.structuredContent as { instruction: { id: string } }
      ).instruction.id;

      // 1. Session start: context + pending instructions
      const ctxRes = await client.callTool({
        name: "project_get_context",
        arguments: { taskId: task.id },
      });
      expect(ctxRes.isError).not.toBe(true);
      const pendingRes = await client.callTool({
        name: "instruction_get_pending",
        arguments: {},
      });
      expect(
        (pendingRes.structuredContent as { count: number }).count,
      ).toBeGreaterThanOrEqual(1);

      // 2. UI pre-queues run without advancing stage out of Plan
      const uiQueued = await client.callTool({
        name: "agent_start_run",
        arguments: {
          taskId: task.id,
          status: "queued",
          autoAdvance: false,
          summary: "Plan: Draft Plan",
        },
      });
      const queuedRunId = (
        uiQueued.structuredContent as { run: { id: string } }
      ).run.id;

      const cardAfterQueue = (
        (
          await client.callTool({
            name: "card_get",
            arguments: { cardId: task.id },
          })
        ).structuredContent as { card: { columnId: string } }
      ).card;
      expect(cardAfterQueue.columnId).toBe("plan");

      // 3. Agent promotes queued run by taskId (no runId needed) -> advances to develop
      const agentStart = await client.callTool({
        name: "agent_start_run",
        arguments: {
          taskId: task.id,
          summary: "Implementing autonomous task",
        },
      });
      const startedRun = (
        agentStart.structuredContent as { run: { id: string; status: string } }
      ).run;
      expect(startedRun.id).toBe(queuedRunId);
      expect(startedRun.status).toBe("running");

      // 4. Progress update + propose decision (remains proposed)
      await client.callTool({
        name: "agent_update_run",
        arguments: {
          runId: queuedRunId,
          touchedFiles: ["src/server/mcp.ts"],
          summary: "Updated MCP instructions",
        },
      });
      const decRes = await client.callTool({
        name: "knowledge_propose_decision",
        arguments: {
          title: "Expose MCP initialization instructions",
          rationale: "Agents discover workflow automatically",
          linkedCardIds: [task.id],
        },
      });
      expect(
        (decRes.structuredContent as { decision: { status: string } }).decision
          .status,
      ).toBe("proposed");

      // 5. Complete run -> advances to Test (review) and syncs touchedFiles
      const completeRes = await client.callTool({
        name: "agent_complete_run",
        arguments: {
          runId: queuedRunId,
          summary: "Implemented and tested",
          touchedFiles: ["src/server/mcp.ts"],
        },
      });
      expect(
        (completeRes.structuredContent as { run: { status: string } }).run
          .status,
      ).toBe("awaiting_review");

      await client.callTool({
        name: "instruction_acknowledge",
        arguments: { instructionId: insId, status: "acknowledged" },
      });

      // 6. Approve run -> DDD-52 sequential progression: Test -> UAT (still review, not done)
      await client.callTool({
        name: "agent_approve_run",
        arguments: { runId: queuedRunId },
      });
      const finalCard = (
        (
          await client.callTool({
            name: "card_get",
            arguments: { cardId: task.id },
          })
        ).structuredContent as {
          card: { columnId: string; taskStatus: string; linkedFiles: string[] };
        }
      ).card;
      expect(finalCard.columnId).toBe("uat");
      expect(finalCard.taskStatus).toBe("review");
      expect(finalCard.linkedFiles).toContain("src/server/mcp.ts");
    } finally {
      await close();
    }
  });

  it("DDD-44: unifies kanban_create_card, enforces blocked state machine, emits AgentRunApproved, and advances custom columns", async () => {
    const { store, client, close } = await createConnectedPair(tempDir);
    try {
      // 1. Create two task cards via kanban_create_card -> routed through CardService (CardCreated + order)
      const create1 = await client.callTool({
        name: "kanban_create_card",
        arguments: { title: "First unified task" },
      });
      const create2 = await client.callTool({
        name: "kanban_create_card",
        arguments: { title: "Second unified task" },
      });
      const cards1 = (
        create1.structuredContent as {
          board: { cards: Array<{ id: string; title: string; order: number }> };
        }
      ).board.cards;
      const cards2 = (
        create2.structuredContent as {
          board: {
            cards: Array<{ id: string; title: string; order: number }>;
            activityEvents: Array<{ eventType: string; cardId: string | null }>;
          };
        }
      ).board;

      const task1 = cards1.find((c) => c.title === "First unified task")!;
      const task2 = cards2.cards.find(
        (c) => c.title === "Second unified task",
      )!;
      expect(task2.order).toBe(task1.order + 1);
      expect(
        cards2.activityEvents.some(
          (e) => e.eventType === "CardCreated" && e.cardId === task1.id,
        ),
      ).toBe(true);

      // 2. Start run, block via agent_update_run with blockerReason, verify card.blocked
      const startRes = await client.callTool({
        name: "agent_start_run",
        arguments: { taskId: task1.id, autoAdvance: false },
      });
      const runId = (startRes.structuredContent as { run: { id: string } }).run
        .id;

      await client.callTool({
        name: "agent_update_run",
        arguments: {
          runId,
          status: "blocked",
          blockerReason: "Waiting for schema",
        },
      });

      const blockedCard = (
        (
          await client.callTool({
            name: "card_get",
            arguments: { cardId: task1.id },
          })
        ).structuredContent as {
          card: { blocked: boolean; blockerReason: string | null };
        }
      ).card;
      expect(blockedCard.blocked).toBe(true);
      expect(blockedCard.blockerReason).toBe("Waiting for schema");

      // 3. Unblock via kanban_update_card with stale blockerReason -> clears reason & requeues run
      await client.callTool({
        name: "kanban_update_card",
        arguments: {
          cardId: task1.id,
          blocked: false,
          blockerReason: "stale",
        },
      });
      const unblockedCard = (
        (
          await client.callTool({
            name: "card_get",
            arguments: { cardId: task1.id },
          })
        ).structuredContent as {
          card: { blocked: boolean; blockerReason: string | null };
        }
      ).card;
      expect(unblockedCard.blocked).toBe(false);
      expect(unblockedCard.blockerReason).toBeNull();

      // 4. Resume, complete, and approve -> emits AgentRunApproved
      await client.callTool({
        name: "agent_start_run",
        arguments: { taskId: task1.id, runId },
      });
      await client.callTool({
        name: "agent_complete_run",
        arguments: { runId, summary: "Done" },
      });
      await client.callTool({
        name: "agent_approve_run",
        arguments: { runId },
      });

      const postApproveData = await store.read();
      expect(
        postApproveData.boards[0]!.activityEvents.some(
          (e) => e.eventType === "AgentRunApproved" && e.cardId === task1.id,
        ),
      ).toBe(true);

      // 5. Custom-column board progression via agent_start_run + agent_complete_run
      await store.update((data) => {
        const board = data.boards[0]!;
        board.columns = [
          {
            id: "col-todo",
            title: "To Do",
            color: "slate",
            order: 0,
            wipLimit: null,
          },
          {
            id: "in_progress",
            title: "In Progress",
            color: "amber",
            order: 1,
            wipLimit: null,
          },
          {
            id: "qa",
            title: "QA Review",
            color: "violet",
            order: 2,
            wipLimit: null,
          },
          {
            id: "done",
            title: "Done",
            color: "emerald",
            order: 3,
            wipLimit: null,
          },
        ];
        const t2 = board.cards.find((c) => c.id === task2.id)!;
        t2.columnId = "col-todo";
        return board;
      });

      const customStart = await client.callTool({
        name: "agent_start_run",
        arguments: { taskId: task2.id },
      });
      const customRunId = (
        customStart.structuredContent as { run: { id: string } }
      ).run.id;

      let customCard = (
        (
          await client.callTool({
            name: "card_get",
            arguments: { cardId: task2.id },
          })
        ).structuredContent as { card: { columnId: string } }
      ).card;
      expect(customCard.columnId).toBe("in_progress");

      await client.callTool({
        name: "agent_complete_run",
        arguments: { runId: customRunId, summary: "Ready for QA" },
      });
      customCard = (
        (
          await client.callTool({
            name: "card_get",
            arguments: { cardId: task2.id },
          })
        ).structuredContent as { card: { columnId: string } }
      ).card;
      expect(customCard.columnId).toBe("qa");
    } finally {
      await close();
    }
  });
});
