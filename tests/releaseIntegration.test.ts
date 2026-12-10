import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createKanbanMcpServer } from "../src/server/mcp.js";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { AgentService } from "../src/server/services/AgentService.js";
import { BoardService } from "../src/server/services/BoardService.js";
import { CardService } from "../src/server/services/CardService.js";
import { ConversationService } from "../src/server/services/ConversationService.js";
import { KnowledgeService } from "../src/server/services/KnowledgeService.js";
import { advanceTaskStageInBoard } from "../src/server/services/taskStageTransition.js";
import { KanbanViewPayloadSchema } from "../src/shared/types.js";
import { executeConfirmAction } from "../src/ui/components/ConfirmButton.js";
import { handleModalKeyDown } from "../src/ui/components/ModalShell.js";
import { runGuardedBoardMutation } from "../src/ui/hooks/useMcpHost.js";

async function connectMcp(repo: SqliteRepository) {
  const server = createKanbanMcpServer({
    store: repo,
    resolveAppHtml: async () => "<!DOCTYPE html><html></html>",
  });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "e2e-client", version: "1.0.0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe("Batch 9 — End-to-End Integration Scenarios (A–F)", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-e2e-release-"),
    );
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("Scenario A: Full AgentRun lifecycle (create task -> start -> dedup -> complete -> reject agent approval -> human approve -> pipeline advance -> history)", async () => {
    const repo = new SqliteRepository(tempDir);
    const { client, close } = await connectMcp(repo);

    try {
      const createdRes = await client.callTool({
        name: "kanban_create_card",
        arguments: {
          type: "task",
          title: "E2E Scenario A Task",
          columnId: "develop",
        },
      });
      expect(createdRes.isError).not.toBe(true);
      const view1 = KanbanViewPayloadSchema.parse(createdRes.structuredContent);
      const task = view1.board.cards.find(
        (c) => c.title === "E2E Scenario A Task",
      )!;
      expect(task).toBeDefined();

      // Start run
      const start1 = await client.callTool({
        name: "agent_start_run",
        arguments: { taskId: task.id, summary: "Implementing feature" },
      });
      expect(start1.isError).not.toBe(true);
      const run1 = (
        start1.structuredContent as { run: { id: string; status: string } }
      ).run;
      expect(run1.status).toBe("running");

      // Duplicate start without runId deduplicates to the active run
      const start2 = await client.callTool({
        name: "agent_start_run",
        arguments: { taskId: task.id, summary: "Duplicate attempt" },
      });
      expect(start2.isError).not.toBe(true);
      const run2 = (start2.structuredContent as { run: { id: string } }).run;
      expect(run2.id).toBe(run1.id);

      // Complete run -> awaiting_review (auto-advances develop -> test)
      const completed = await client.callTool({
        name: "agent_complete_run",
        arguments: {
          runId: run1.id,
          summary: "Completed feature implementation",
          result: "Implemented and tested locally",
          touchedFiles: ["src/feature.ts"],
        },
      });
      expect(completed.isError).not.toBe(true);
      const completedRun = (
        completed.structuredContent as { run: { status: string } }
      ).run;
      expect(completedRun.status).toBe("awaiting_review");

      // After complete, task moved from develop -> test
      const afterCompleteRes = await client.callTool({
        name: "kanban_get_board",
        arguments: {},
      });
      const afterCompleteView = KanbanViewPayloadSchema.parse(
        afterCompleteRes.structuredContent,
      );
      expect(
        afterCompleteView.board.cards.find((c) => c.id === task.id)?.columnId,
      ).toBe("test");

      // Verify agent_approve_run is restricted to app visibility (not exposed to models)
      const { tools } = await client.listTools();
      const approveTool = tools.find((t) => t.name === "agent_approve_run");
      expect(approveTool).toBeDefined();
      const approveMeta = approveTool?._meta as
        { ui?: { visibility?: string[] } } | undefined;
      expect(approveMeta?.ui?.visibility).toEqual(["app"]);

      // Reject model self-approval via agent_update_run
      const selfApprove = await client.callTool({
        name: "agent_update_run",
        arguments: { runId: run1.id, status: "approved" },
      });
      expect(selfApprove.isError).toBe(true);

      // Human approval advances test -> uat and records approved status + history
      const approved = await client.callTool({
        name: "agent_approve_run",
        arguments: { runId: run1.id },
      });
      expect(approved.isError).not.toBe(true);

      const boardRes = await client.callTool({
        name: "kanban_get_board",
        arguments: {},
      });
      const finalView = KanbanViewPayloadSchema.parse(
        boardRes.structuredContent,
      );
      const finalTask = finalView.board.cards.find((c) => c.id === task.id)!;
      expect(finalTask.columnId).toBe("uat");
      expect(
        finalView.board.agentRuns.find((r) => r.id === run1.id)?.status,
      ).toBe("approved");
      expect(
        finalView.board.activityEvents.some(
          (e) => e.eventType === "AgentRunApproved" && e.cardId === task.id,
        ),
      ).toBe(true);
    } finally {
      await close();
      repo.close();
    }
  });

  it("Scenario B: Concurrent AgentRun start calls + repository reload persistence", async () => {
    const repo1 = new SqliteRepository(tempDir);
    const activity1 = new ActivityService();
    const cards1 = new CardService(repo1, activity1);
    const agents1 = new AgentService(repo1, activity1);

    const { card } = await cards1.createCard({
      type: "task",
      title: "Concurrent Start Task",
    });

    const results = await Promise.all([
      agents1.startRunWithTransition({ taskId: card.id, summary: "Caller 1" }),
      agents1.startRunWithTransition({ taskId: card.id, summary: "Caller 2" }),
      agents1.startRunWithTransition({ taskId: card.id, summary: "Caller 3" }),
    ]);

    const uniqueIds = new Set(results.map((r) => r.run.id));
    expect(uniqueIds.size).toBe(1);
    repo1.close();

    // Reload repository from disk and verify deduplication persists across restarts
    const repo2 = new SqliteRepository(tempDir);
    const agents2 = new AgentService(repo2, new ActivityService());
    try {
      const retried = await agents2.startRunWithTransition({
        taskId: card.id,
        summary: "Caller after restart",
      });
      expect(retried.run.id).toBe(results[0]?.run.id);
      expect(retried.alreadyActive).toBe(true);

      const store = await repo2.read();
      const board = repo2.resolveBoard(store, undefined);
      const runs = board.agentRuns.filter((r) => r.taskId === card.id);
      expect(runs).toHaveLength(1);
      expect(runs[0]?.id).toBe(results[0]?.run.id);
      expect(runs[0]?.status).toBe("running");
    } finally {
      repo2.close();
    }
  });

  it("Scenario C: Instruction delivery lifecycle including delivery_unknown on post-send persistence failure and explicit human recovery", async () => {
    const repo = new SqliteRepository(tempDir);
    const activity = new ActivityService();
    const convs = new ConversationService(repo, activity);

    try {
      const ins = await convs.queueInstruction({
        content: "Run release checklist",
        conversationId: "conv-e2e-c",
      });
      expect(ins.status).toBe("queued");

      // Begin sending -> sending
      const sending = await convs.markSending(undefined, ins.id);
      expect(sending.status).toBe("sending");

      // Simulate host send succeeded, then post-send markDelivered persistence fails -> delivery_unknown
      const origUpdate = repo.update.bind(repo);
      const failOnceSpy = vi
        .spyOn(repo, "update")
        .mockImplementationOnce(async () => {
          throw new Error("Simulated SQLite persistence failure after send");
        })
        .mockImplementation((fn) => origUpdate(fn));
      await expect(convs.markDelivered(undefined, ins.id)).rejects.toThrow(
        "Simulated SQLite persistence failure after send",
      );
      failOnceSpy.mockRestore();

      const unknown = await convs.markDeliveryUnknown(
        undefined,
        ins.id,
        "Simulated SQLite persistence failure after send",
      );
      expect(unknown.status).toBe("delivery_unknown");

      // Agent pickup excludes delivery_unknown
      const pending = await convs.getPendingInstructions(undefined, false);
      expect(pending.some((p) => p.id === ins.id)).toBe(false);

      // Automatic resend without allowResendUnknown is rejected
      await expect(convs.markSending(undefined, ins.id)).rejects.toMatchObject({
        code: "INVALID_STATE",
      });

      // Explicit human recovery (allowResendUnknown: true) succeeds and acknowledges
      const resent = await convs.markSending(undefined, ins.id, {
        allowResendUnknown: true,
      });
      expect(resent.status).toBe("sending");
      const delivered = await convs.markDelivered(undefined, ins.id);
      expect(delivered.status).toBe("delivered");
      const acked = await convs.acknowledgeInstruction(undefined, ins.id);
      expect(acked.status).toBe("acknowledged");
    } finally {
      repo.close();
    }
  });

  it("Scenario D: Pipeline Simple, Advanced, and custom with conflicting IDs/explicit roles", async () => {
    const repo = new SqliteRepository(tempDir);
    const activity = new ActivityService();
    const boards = new BoardService(repo, activity);
    const cards = new CardService(repo, activity);
    const agents = new AgentService(repo, activity);

    try {
      const simple = await boards.createBoard({
        name: "Simple Pipeline",
        preset: "simple",
      });
      expect(simple.board.columns.map((c) => c.role)).toEqual([
        "backlog",
        "active",
        "review",
        "done",
      ]);

      const advanced = await boards.createBoard({
        name: "Advanced Pipeline",
        preset: "advanced",
      });
      expect(advanced.board.columns).toHaveLength(7);

      // 1) In-memory legacy board where untyped column ID "review" (no role) coexists with "stage-x" (role: "review")
      const untypedAliasBoard = await boards.createBoard({
        name: "Untyped Alias vs Explicit Role",
        preset: "simple",
      });
      const legacyBoard = structuredClone(untypedAliasBoard.board);
      legacyBoard.columns = [
        {
          id: "review",
          title: "Review Alias",
          color: "slate",
          order: 0,
          wipLimit: null,
          action: null,
        },
        {
          id: "build",
          title: "Build",
          role: "active",
          color: "blue",
          order: 1,
          wipLimit: null,
          action: null,
        },
        {
          id: "stage-x",
          title: "QA Gate",
          role: "review",
          color: "amber",
          order: 2,
          wipLimit: null,
          action: null,
        },
        {
          id: "shipped",
          title: "Shipped",
          role: "done",
          color: "emerald",
          order: 3,
          wipLimit: null,
          action: null,
        },
      ];
      const { card: aliasCard } = await cards.createCard({
        boardId: untypedAliasBoard.board.id,
        type: "task",
        title: "Explicit role beats untyped alias",
      });
      const legacyCard = { ...aliasCard, columnId: "build" };
      legacyBoard.cards.push(legacyCard);
      const aliasTransition = advanceTaskStageInBoard(
        legacyBoard,
        legacyCard,
        "test",
        { actor: "test-actor", now: new Date().toISOString() },
      );
      expect(aliasTransition.moved).toBe(true);
      expect(aliasTransition.toColumnId).toBe("stage-x");

      // 2) Custom board where column ID "review" has explicit role "backlog" and "stage-x" has role "review"
      const custom = await boards.createBoard({
        name: "Custom Conflicting IDs",
        preset: "simple",
      });
      await boards.saveColumns(custom.board.id, [
        {
          id: "review",
          title: "Intake",
          role: "backlog",
          color: "slate",
          order: 0,
          wipLimit: null,
          action: null,
        },
        {
          id: "build",
          title: "Build",
          role: "active",
          color: "blue",
          order: 1,
          wipLimit: null,
          action: null,
        },
        {
          id: "stage-x",
          title: "QA Gate",
          role: "review",
          color: "amber",
          order: 2,
          wipLimit: null,
          action: null,
        },
        {
          id: "shipped",
          title: "Shipped",
          role: "done",
          color: "emerald",
          order: 3,
          wipLimit: null,
          action: null,
        },
      ]);

      const { card } = await cards.createCard({
        boardId: custom.board.id,
        type: "task",
        title: "Role priority task",
        columnId: "build",
      });
      const { run } = await agents.startRunWithTransition({
        boardId: custom.board.id,
        taskId: card.id,
      });
      await agents.completeRunWithTransition({
        boardId: custom.board.id,
        runId: run.id,
        summary: "Ready for QA",
        result: "Ready for QA",
      });

      // After complete, advances to "stage-x" (role: "review"), NOT "review" (role: "backlog")
      const afterComplete = repo.resolveBoard(
        await repo.read(),
        custom.board.id,
      );
      expect(afterComplete.cards.find((c) => c.id === card.id)?.columnId).toBe(
        "stage-x",
      );

      await agents.approveRun(custom.board.id, run.id);

      const reloaded = await repo.read();
      const updatedBoard = repo.resolveBoard(reloaded, custom.board.id);
      const movedCard = updatedBoard.cards.find((c) => c.id === card.id)!;
      expect(movedCard.columnId).toBe("shipped");
    } finally {
      repo.close();
    }
  });

  it("Scenario E: Full SQLite persistence across server restart", async () => {
    const repo1 = new SqliteRepository(tempDir);
    const activity1 = new ActivityService();
    const boards1 = new BoardService(repo1, activity1);
    const cards1 = new CardService(repo1, activity1);
    const convs1 = new ConversationService(repo1, activity1);
    const knowledge1 = new KnowledgeService(repo1, activity1);
    const agents1 = new AgentService(repo1, activity1);

    const b2 = await boards1.createBoard({ name: "Second Persistent Board" });
    const { card } = await cards1.createCard({
      boardId: b2.board.id,
      type: "task",
      title: "Persisted across restart",
    });
    const msg = await convs1.addMessage({
      boardId: b2.board.id,
      conversationId: "conv-restart-thread",
      authorType: "user",
      content: "Check persistence",
      cardId: card.id,
    });
    const ins = await convs1.queueInstruction({
      boardId: b2.board.id,
      taskId: card.id,
      conversationId: msg.conversationId,
      content: "Verify SQLite reload",
    });
    const dec = await knowledge1.proposeDecision({
      boardId: b2.board.id,
      title: "Use WAL mode",
      description: "Safe concurrent readers",
      proposedBy: "agent",
    });
    const { run } = await agents1.startRunWithTransition({
      boardId: b2.board.id,
      taskId: card.id,
    });
    await agents1.completeRunWithTransition({
      boardId: b2.board.id,
      runId: run.id,
      summary: "Done before restart",
      result: "Done before restart",
    });
    repo1.close();

    // Restart with fresh repo + MCP server
    const repo2 = new SqliteRepository(tempDir);
    const { client, close } = await connectMcp(repo2);
    try {
      const boardRes = await client.callTool({
        name: "kanban_get_board",
        arguments: { boardId: b2.board.id },
      });
      const view = KanbanViewPayloadSchema.parse(boardRes.structuredContent);
      expect(view.board.name).toBe("Second Persistent Board");
      expect(view.board.cards.some((c) => c.id === card.id)).toBe(true);
      expect(
        view.board.messages.some((m) => m.content === "Check persistence"),
      ).toBe(true);
      expect(view.board.pendingInstructions.some((p) => p.id === ins.id)).toBe(
        true,
      );
      expect(view.board.decisions.some((d) => d.id === dec.id)).toBe(true);
      expect(view.board.agentRuns.find((r) => r.id === run.id)?.status).toBe(
        "awaiting_review",
      );
    } finally {
      await close();
      repo2.close();
    }
  });

  it("Scenario F: UI modal keyboard navigation, ConfirmButton double-click/failure guards, and board-switch race handling", async () => {
    // 1. Modal keyboard navigation (Escape + Tab / Shift+Tab focus trap)
    const btn1 = {
      tabIndex: 0,
      focus: vi.fn(),
      hasAttribute: () => false,
      getAttribute: () => null,
    } as unknown as HTMLElement & { focus: ReturnType<typeof vi.fn> };
    const btn2 = {
      tabIndex: 0,
      focus: vi.fn(),
      hasAttribute: () => false,
      getAttribute: () => null,
    } as unknown as HTMLElement & { focus: ReturnType<typeof vi.fn> };
    const backdrop = {
      contains: () => true,
      querySelectorAll: () => ({
        length: 2,
        item: (i: number) => (i === 0 ? btn1 : btn2),
        [Symbol.iterator]: function* () {
          yield btn1;
          yield btn2;
        },
      }),
    } as unknown as HTMLElement;
    const doc = {
      activeElement: btn2,
      querySelectorAll: () => ({ length: 1, item: () => backdrop }),
    } as unknown as Document;

    const tabPreventDefault = vi.fn();
    expect(
      handleModalKeyDown(
        {
          key: "Tab",
          shiftKey: false,
          isComposing: false,
          preventDefault: tabPreventDefault,
        },
        { backdrop, modal: backdrop, onClose: vi.fn(), doc },
      ),
    ).toBe(true);
    expect(tabPreventDefault).toHaveBeenCalledTimes(1);
    expect(btn1.focus).toHaveBeenCalledTimes(1);

    const onClose = vi.fn();
    expect(
      handleModalKeyDown(
        {
          key: "Escape",
          shiftKey: false,
          isComposing: false,
          preventDefault: vi.fn(),
        },
        { backdrop, modal: backdrop, onClose, doc },
      ),
    ).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 2. ConfirmButton double-click prevention + failed-result retention
    let inFlight = false;
    let pending = false;
    let confirming = true;
    let release!: () => void;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const cb = {
      isDisabled: () => false,
      isInFlight: () => inFlight,
      setInFlight: (v: boolean) => {
        inFlight = v;
      },
      setPending: (v: boolean) => {
        pending = v;
      },
      setConfirming: (v: boolean) => {
        confirming = v;
      },
    };
    const p1 = executeConfirmAction(onConfirm, cb);
    expect(await executeConfirmAction(onConfirm, cb)).toBe(false);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    release();
    expect(await p1).toBe(true);
    expect(pending).toBe(false);
    expect(confirming).toBe(false);

    confirming = true;
    expect(await executeConfirmAction(() => false, cb)).toBe(false);
    expect(confirming).toBe(true);
    expect(pending).toBe(false);

    // 3. Board-switch race handling (including injectBoardId + stale rejection)
    let activeBoardId: string | undefined = "board-1";
    let committed = false;
    let rejectMutation!: (err: Error) => void;
    const setErrorMessage = vi.fn();
    const pushToast = vi.fn();
    const race = runGuardedBoardMutation(
      "kanban_update_card",
      { cardId: "KBG-1", title: "Stale" },
      { injectBoardId: true, errorToastTitle: "Update failed" },
      {
        callServerTool: () =>
          new Promise((_, reject) => {
            rejectMutation = reject;
          }),
        getActiveBoardId: () => activeBoardId,
        applyToolResult: () => {
          committed = true;
          return null;
        },
        setErrorMessage,
        pushToast,
      },
    );
    activeBoardId = "board-2";
    rejectMutation(new Error("Old board transport failure"));
    expect(await race).toBeNull();
    expect(committed).toBe(false);
    expect(setErrorMessage).not.toHaveBeenCalled();
    expect(pushToast).not.toHaveBeenCalled();
  });
});
