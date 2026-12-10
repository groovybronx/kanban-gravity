import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APP_RESOURCE_URI, createKanbanMcpServer } from "../src/server/mcp.js";
import { pickWorkspaceDirectory } from "../src/server/mcp/boardTools.js";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { KanbanViewPayloadSchema } from "../src/shared/types.js";

describe("Kanban Gravity MCP Server", () => {
  let tempDir: string;
  let client: Client;
  let closeAll: () => Promise<void>;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kanban-gravity-mcp-"));
    const store = new SqliteRepository(tempDir);
    const server = createKanbanMcpServer({
      store,
      resolveAppHtml: async () =>
        "<!DOCTYPE html><html><body>Kanban Test UI</body></html>",
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test-client", version: "1.0.0" });

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    closeAll = async () => {
      await client.close();
      await server.close();
      store.close();
    };
  });

  afterEach(async () => {
    await closeAll();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("exposes the ui:// resource with MCP App MIME type", async () => {
    const listed = await client.listResources();
    const uiResource = listed.resources.find((r) => r.uri === APP_RESOURCE_URI);
    expect(uiResource).toBeDefined();
    expect(uiResource?.mimeType).toBe(RESOURCE_MIME_TYPE);

    const read = await client.readResource({ uri: APP_RESOURCE_URI });
    expect(read.contents).toHaveLength(1);
    const first = read.contents[0];
    expect(first?.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(
      "text" in (first ?? {}) && (first as { text: string }).text,
    ).toContain("Kanban Test UI");
  });

  it("declares aux_pane and global entrypoints on open_kanban and handles empty {} input", async () => {
    const tools = await client.listTools();
    const openTool = tools.tools.find((t) => t.name === "open_kanban");
    expect(openTool).toBeDefined();
    const meta = openTool?._meta as Record<string, unknown> | undefined;
    expect(meta?.["ui"]).toMatchObject({ resourceUri: APP_RESOURCE_URI });
    expect(meta?.["com.google.antigravity/ui"]).toEqual({
      entrypoints: [
        { type: "aux_pane", title: "Kanban" },
        { type: "global", title: "Kanban Gravity" },
      ],
    });

    const result = await client.callTool({
      name: "open_kanban",
      arguments: {},
    });
    expect(result.isError).not.toBe(true);
    const parsed = KanbanViewPayloadSchema.safeParse(result.structuredContent);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.board.columns).toHaveLength(7);
    }
  });

  it("runs a configured shell column action and persists execution history", async () => {
    const initial = await client.callTool({
      name: "kanban_get_board",
      arguments: {},
    });
    const view = KanbanViewPayloadSchema.parse(initial.structuredContent);

    // Link board to tempDir and configure a shell_command on the 'test' column
    await client.callTool({
      name: "kanban_update_board",
      arguments: { boardId: view.board.id, workspacePath: tempDir },
    });

    const updatedColumns = view.board.columns.map((col) =>
      col.id === "test"
        ? {
            ...col,
            action: {
              kind: "shell_command" as const,
              label: "Echo Card",
              command: "printf 'tested:%s|raw:{{card.id}}' \"$KANBAN_CARD_ID\"",
              timeoutMs: 5_000,
            },
          }
        : col,
    );
    await client.callTool({
      name: "kanban_save_columns",
      arguments: { boardId: view.board.id, columns: updatedColumns },
    });

    await client.callTool({
      name: "kanban_move_card",
      arguments: {
        boardId: view.board.id,
        cardId: "KBG-01",
        targetColumnId: "test",
      },
    });

    const runResult = await client.callTool({
      name: "kanban_run_shell_action",
      arguments: { boardId: view.board.id, cardId: "KBG-01" },
    });
    expect(runResult.isError).not.toBe(true);
    const afterRun = KanbanViewPayloadSchema.parse(runResult.structuredContent);
    expect(afterRun.board.actionHistory).toHaveLength(1);
    expect(afterRun.board.actionHistory[0]?.status).toBe("success");
    expect(afterRun.board.actionHistory[0]?.output).toBe(
      "tested:KBG-01|raw:{{card.id}}",
    );
  });

  it("registers all V1 tools and enforces app-only visibility on restricted tools", async () => {
    const listed = await client.listTools();
    const byName = new Map(listed.tools.map((t) => [t.name, t]));

    const expectedNewTools = [
      "project_get_overview",
      "project_get_context",
      "card_get",
      "card_search",
      "card_archive",
      "card_link",
      "card_convert",
      "conversation_add_message",
      "conversation_get",
      "instruction_queue",
      "instruction_get_pending",
      "instruction_acknowledge",
      "knowledge_search",
      "knowledge_propose_decision",
      "knowledge_approve_decision",
      "knowledge_reject_decision",
      "agent_start_run",
      "agent_update_run",
      "agent_complete_run",
      "agent_report_blocker",
    ];

    for (const name of expectedNewTools) {
      expect(byName.has(name), `Expected tool ${name} to be registered`).toBe(
        true,
      );
    }

    for (const appOnlyTool of [
      "knowledge_approve_decision",
      "knowledge_reject_decision",
      "kanban_record_action_run",
      "kanban_run_shell_action",
    ]) {
      const meta = byName.get(appOnlyTool)?._meta as
        { ui?: { visibility?: string[] } } | undefined;
      expect(meta?.ui?.visibility).toEqual(["app"]);
    }

    const proposeMeta = byName.get("knowledge_propose_decision")?._meta as
      { ui?: { visibility?: string[] } } | undefined;
    expect(proposeMeta?.ui?.visibility).not.toEqual(["app"]);
  });

  it("supports project overview, context builder, card search, link, convert, and archive", async () => {
    const createdIdea = await client.callTool({
      name: "kanban_create_card",
      arguments: {
        type: "idea",
        title: "Offline sync idea",
        description: "Explore local-first sync",
        tags: ["sync", "v1"],
      },
    });
    expect(createdIdea.isError).not.toBe(true);
    const ideaView = KanbanViewPayloadSchema.parse(
      createdIdea.structuredContent,
    );
    const newIdea = ideaView.board.cards.find(
      (c) => c.title === "Offline sync idea",
    );
    expect(newIdea).toBeDefined();

    const pinnedRes = await client.callTool({
      name: "kanban_update_card",
      arguments: { cardId: newIdea!.id, pinned: true, ideaStatus: "exploring" },
    });
    expect(pinnedRes.isError).not.toBe(true);
    const pinnedCard = KanbanViewPayloadSchema.parse(
      pinnedRes.structuredContent,
    ).board.cards.find((c) => c.id === newIdea!.id);
    expect(pinnedCard?.pinned).toBe(true);
    expect(pinnedCard?.ideaStatus).toBe("exploring");

    const converted = await client.callTool({
      name: "card_convert",
      arguments: {
        ideaId: newIdea!.id,
        tasks: [
          {
            title: "Design sync protocol",
            priority: "high",
            tags: ["sync"],
          },
        ],
      },
    });
    expect(converted.isError).not.toBe(true);
    const convertedData = converted.structuredContent as {
      idea: { id: string; ideaStatus: string; linkedCardIds: string[] };
      tasks: Array<{ id: string; type: string; linkedCardIds: string[] }>;
    };
    expect(convertedData.idea.ideaStatus).toBe("converted");
    expect(convertedData.tasks).toHaveLength(1);
    const convertedTaskId = convertedData.tasks[0]!.id;
    expect(convertedData.idea.linkedCardIds).toContain(convertedTaskId);

    const linked = await client.callTool({
      name: "card_link",
      arguments: { sourceCardId: "KBG-01", targetCardId: convertedTaskId },
    });
    expect(linked.isError).not.toBe(true);

    const fetched = await client.callTool({
      name: "card_get",
      arguments: { cardId: convertedTaskId },
    });
    expect(fetched.isError).not.toBe(true);
    expect(
      (fetched.structuredContent as { card: { id: string } }).card.id,
    ).toBe(convertedTaskId);

    const searched = await client.callTool({
      name: "card_search",
      arguments: { query: "sync", tags: ["sync"] },
    });
    expect(searched.isError).not.toBe(true);
    expect((searched.structuredContent as { count: number }).count).toBe(2);

    const archived = await client.callTool({
      name: "card_archive",
      arguments: { cardId: newIdea!.id, actor: "user" },
    });
    expect(archived.isError).not.toBe(true);
    expect(
      (archived.structuredContent as { card: { archivedAt: string | null } })
        .card.archivedAt,
    ).not.toBeNull();

    const overview = await client.callTool({
      name: "project_get_overview",
      arguments: {},
    });
    expect(overview.isError).not.toBe(true);
    expect(
      (overview.structuredContent as { counts: { archivedCards: number } })
        .counts.archivedCards,
    ).toBe(1);

    const ctx = await client.callTool({
      name: "project_get_context",
      arguments: { taskId: convertedTaskId },
    });
    expect(ctx.isError).not.toBe(true);
    expect(
      (ctx.structuredContent as { activeTask: { id: string } | null })
        .activeTask?.id,
    ).toBe(convertedTaskId);
  });

  it("supports conversations, pending instructions, knowledge decisions, and agent runs", async () => {
    const msgRes = await client.callTool({
      name: "conversation_add_message",
      arguments: {
        cardId: "KBG-01",
        authorType: "user",
        content: "Please prioritize this task.",
      },
    });
    expect(msgRes.isError).not.toBe(true);

    const convRes = await client.callTool({
      name: "conversation_get",
      arguments: { cardId: "KBG-01" },
    });
    expect(convRes.isError).not.toBe(true);
    expect((convRes.structuredContent as { count: number }).count).toBe(1);

    const queueRes = await client.callTool({
      name: "instruction_queue",
      arguments: {
        taskId: "KBG-01",
        content: "Run vitest before marking complete",
      },
    });
    expect(queueRes.isError).not.toBe(true);
    const insId = (
      queueRes.structuredContent as { instruction: { id: string } }
    ).instruction.id;

    const pendingRes = await client.callTool({
      name: "instruction_get_pending",
      arguments: {},
    });
    expect(pendingRes.isError).not.toBe(true);
    expect((pendingRes.structuredContent as { count: number }).count).toBe(1);

    const ackRes = await client.callTool({
      name: "instruction_acknowledge",
      arguments: { instructionId: insId },
    });
    expect(ackRes.isError).not.toBe(true);
    expect(
      (ackRes.structuredContent as { instruction: { status: string } })
        .instruction.status,
    ).toBe("acknowledged");

    const proposeRes = await client.callTool({
      name: "knowledge_propose_decision",
      arguments: {
        title: "Use Zod for MCP boundaries",
        rationale: "Type-safe runtime validation",
        proposedBy: "agent",
        tags: ["architecture"],
      },
    });
    expect(proposeRes.isError).not.toBe(true);
    const decId = (
      proposeRes.structuredContent as {
        decision: { id: string; status: string };
      }
    ).decision.id;
    expect(
      (proposeRes.structuredContent as { decision: { status: string } })
        .decision.status,
    ).toBe("proposed");

    const approveRes = await client.callTool({
      name: "knowledge_approve_decision",
      arguments: { decisionId: decId, approvedBy: "david" },
    });
    expect(approveRes.isError).not.toBe(true);
    expect(
      (approveRes.structuredContent as { decision: { status: string } })
        .decision.status,
    ).toBe("approved");

    const searchKnowledge = await client.callTool({
      name: "knowledge_search",
      arguments: { query: "Zod", status: "approved" },
    });
    expect(searchKnowledge.isError).not.toBe(true);
    expect(
      (searchKnowledge.structuredContent as { decisions: unknown[] }).decisions,
    ).toHaveLength(1);

    const proposeSecond = await client.callTool({
      name: "knowledge_propose_decision",
      arguments: { title: "Rejected option", proposedBy: "agent" },
    });
    const dec2Id = (
      proposeSecond.structuredContent as { decision: { id: string } }
    ).decision.id;
    const rejectRes = await client.callTool({
      name: "knowledge_reject_decision",
      arguments: { decisionId: dec2Id },
    });
    expect(rejectRes.isError).not.toBe(true);
    expect(
      (rejectRes.structuredContent as { decision: { status: string } }).decision
        .status,
    ).toBe("rejected");

    const startRun = await client.callTool({
      name: "agent_start_run",
      arguments: { taskId: "KBG-01", summary: "Implementing feature" },
    });
    expect(startRun.isError).not.toBe(true);
    const runId = (startRun.structuredContent as { run: { id: string } }).run
      .id;

    const updateRun = await client.callTool({
      name: "agent_update_run",
      arguments: {
        runId,
        summary: "Added MCP tools",
        touchedFiles: ["src/server/mcp.ts"],
      },
    });
    expect(updateRun.isError).not.toBe(true);

    const completeRun = await client.callTool({
      name: "agent_complete_run",
      arguments: {
        runId,
        summary: "Ready for review",
        result: "All tools added",
      },
    });
    expect(completeRun.isError).not.toBe(true);
    expect(
      (completeRun.structuredContent as { run: { status: string } }).run.status,
    ).toBe("awaiting_review");

    const blockerRes = await client.callTool({
      name: "agent_report_blocker",
      arguments: {
        taskId: "KBG-01",
        blockerReason: "Need API key",
      },
    });
    expect(blockerRes.isError).not.toBe(true);
    expect(
      (blockerRes.structuredContent as { card: { blocked: boolean } }).card
        .blocked,
    ).toBe(true);
  });

  it("returns isError: true for invalid IDs and domain errors", async () => {
    const badCard = await client.callTool({
      name: "card_get",
      arguments: { cardId: "NONEXISTENT" },
    });
    expect(badCard.isError).toBe(true);

    const selfLink = await client.callTool({
      name: "card_link",
      arguments: { sourceCardId: "KBG-01", targetCardId: "KBG-01" },
    });
    expect(selfLink.isError).toBe(true);

    const badAck = await client.callTool({
      name: "instruction_acknowledge",
      arguments: { instructionId: "missing-ins" },
    });
    expect(badAck.isError).toBe(true);

    const badDecision = await client.callTool({
      name: "knowledge_approve_decision",
      arguments: { decisionId: "missing-dec" },
    });
    expect(badDecision.isError).toBe(true);

    const badRun = await client.callTool({
      name: "agent_start_run",
      arguments: { taskId: "missing-task" },
    });
    expect(badRun.isError).toBe(true);
  });

  it("supports Step 5 UI-only tools: instruction delivery/failure, decision supersede, and agent run approval", async () => {
    const tools = await client.listTools();
    const uiOnlyNames = [
      "instruction_mark_delivered",
      "instruction_fail",
      "knowledge_supersede_decision",
      "agent_approve_run",
    ];
    for (const toolName of uiOnlyNames) {
      const tool = tools.tools.find((t) => t.name === toolName);
      expect(tool).toBeDefined();
      const uiMeta = tool?._meta?.ui as { visibility?: string[] } | undefined;
      expect(uiMeta?.visibility).toEqual(["app"]);
    }

    // 1. Instruction lifecycle: queued -> failed -> delivered -> acknowledged
    const queued = await client.callTool({
      name: "instruction_queue",
      arguments: { taskId: "KBG-01", content: "Run full regression suite" },
    });
    expect(queued.isError).not.toBe(true);
    const insId = (
      queued.structuredContent as {
        instruction: { id: string; status: string };
      }
    ).instruction.id;
    expect(
      (queued.structuredContent as { instruction: { status: string } })
        .instruction.status,
    ).toBe("queued");

    const failed = await client.callTool({
      name: "instruction_fail",
      arguments: { instructionId: insId, error: "Host offline" },
    });
    expect(failed.isError).not.toBe(true);
    expect(
      (
        failed.structuredContent as {
          instruction: { status: string; retryCount: number; error: string };
        }
      ).instruction,
    ).toMatchObject({
      status: "failed",
      retryCount: 1,
      error: "Host offline",
    });

    const delivered = await client.callTool({
      name: "instruction_mark_delivered",
      arguments: { instructionId: insId },
    });
    expect(delivered.isError).not.toBe(true);
    expect(
      (delivered.structuredContent as { instruction: { status: string } })
        .instruction.status,
    ).toBe("delivered");

    const acked = await client.callTool({
      name: "instruction_acknowledge",
      arguments: { instructionId: insId, actor: "agent" },
    });
    expect(acked.isError).not.toBe(true);
    expect(
      (acked.structuredContent as { instruction: { status: string } })
        .instruction.status,
    ).toBe("acknowledged");

    // 2. Decision supersede workflow
    const dec1 = await client.callTool({
      name: "knowledge_propose_decision",
      arguments: { title: "JSON V1 store", proposedBy: "agent" },
    });
    const dec1Id = (dec1.structuredContent as { decision: { id: string } })
      .decision.id;
    await client.callTool({
      name: "knowledge_approve_decision",
      arguments: { decisionId: dec1Id, approvedBy: "user" },
    });

    const dec2 = await client.callTool({
      name: "knowledge_propose_decision",
      arguments: { title: "SQLite V2 store", proposedBy: "user" },
    });
    const dec2Id = (dec2.structuredContent as { decision: { id: string } })
      .decision.id;
    await client.callTool({
      name: "knowledge_approve_decision",
      arguments: { decisionId: dec2Id, approvedBy: "user" },
    });

    const superseded = await client.callTool({
      name: "knowledge_supersede_decision",
      arguments: { decisionId: dec1Id, supersededById: dec2Id },
    });
    expect(superseded.isError).not.toBe(true);
    expect(
      (
        superseded.structuredContent as {
          decision: { status: string; supersededById: string };
        }
      ).decision,
    ).toMatchObject({
      status: "superseded",
      supersededById: dec2Id,
    });

    // 3. AgentRun approval does NOT auto-complete the task
    const startRun = await client.callTool({
      name: "agent_start_run",
      arguments: { taskId: "KBG-01", summary: "Drafting changes" },
    });
    const runId = (startRun.structuredContent as { run: { id: string } }).run
      .id;
    await client.callTool({
      name: "agent_complete_run",
      arguments: { runId, summary: "Done drafting" },
    });

    const approvedRun = await client.callTool({
      name: "agent_approve_run",
      arguments: { runId },
    });
    expect(approvedRun.isError).not.toBe(true);
    expect(
      (approvedRun.structuredContent as { run: { status: string } }).run.status,
    ).toBe("approved");

    const cardAfter = await client.callTool({
      name: "card_get",
      arguments: { cardId: "KBG-01" },
    });
    expect(
      (cardAfter.structuredContent as { card: { taskStatus: string } }).card
        .taskStatus,
    ).not.toBe("done");
  });

  it("exposes git_get_status and git_link_card MCP tools for read-only repo inspection and card linking", async () => {
    const execGit = promisify(execFile);
    const repoDir = path.join(tempDir, "git-repo");
    await fs.mkdir(repoDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "MCP Test",
      GIT_AUTHOR_EMAIL: "mcp@example.com",
      GIT_COMMITTER_NAME: "MCP Test",
      GIT_COMMITTER_EMAIL: "mcp@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      LC_ALL: "C",
    };

    await execGit("git", ["init", "-b", "feat/mcp-git"], {
      cwd: repoDir,
      env: gitEnv,
    });
    await fs.writeFile(path.join(repoDir, "app.ts"), "export const v = 1;\n");
    await execGit("git", ["add", "app.ts"], { cwd: repoDir, env: gitEnv });
    await execGit("git", ["commit", "-m", "feat: initial mcp git commit"], {
      cwd: repoDir,
      env: gitEnv,
    });
    const headSha = (
      await execGit("git", ["rev-parse", "HEAD"], { cwd: repoDir, env: gitEnv })
    ).stdout.trim();
    await fs.writeFile(path.join(repoDir, "app.ts"), "export const v = 2;\n");

    await client.callTool({
      name: "kanban_update_board",
      arguments: { boardId: "board-default", workspacePath: repoDir },
    });

    const gitStatusRes = await client.callTool({
      name: "git_get_status",
      arguments: {},
    });
    expect(gitStatusRes.isError).not.toBe(true);
    expect(gitStatusRes.structuredContent).toMatchObject({
      available: true,
      branch: "feat/mcp-git",
      headSha,
      isDirty: true,
    });

    const linkRes = await client.callTool({
      name: "git_link_card",
      arguments: {
        cardId: "KBG-01",
        linkCurrentBranch: true,
        commitShas: [headSha],
        linkModifiedFiles: true,
      },
    });
    expect(linkRes.isError).not.toBe(true);
    expect(linkRes.structuredContent).toMatchObject({
      linkedBranch: "feat/mcp-git",
      addedFiles: ["app.ts"],
    });

    const cardAfter = await client.callTool({
      name: "card_get",
      arguments: { cardId: "KBG-01" },
    });
    expect(
      (
        cardAfter.structuredContent as {
          card: {
            gitBranch: string | null;
            gitCommits: Array<{ sha: string }>;
            linkedFiles: string[];
          };
        }
      ).card,
    ).toMatchObject({
      gitBranch: "feat/mcp-git",
      linkedFiles: ["app.ts"],
    });

    const unlinkRes = await client.callTool({
      name: "git_link_card",
      arguments: {
        cardId: "KBG-01",
        branch: null,
        removeCommitShas: [headSha.slice(0, 7)],
      },
    });
    expect(unlinkRes.isError).not.toBe(true);
    expect(unlinkRes.structuredContent).toMatchObject({
      changed: true,
      linkedBranch: null,
    });

    const cardUnlinked = await client.callTool({
      name: "card_get",
      arguments: { cardId: "KBG-01" },
    });
    expect(
      (
        cardUnlinked.structuredContent as {
          card: {
            gitBranch: string | null;
            gitCommits: Array<{ sha: string }>;
          };
        }
      ).card,
    ).toMatchObject({
      gitBranch: null,
      gitCommits: [],
    });
  });

  it("serializes full card, checklist, context, search, conversation, and instruction details in content[0].text", async () => {
    const getText = (
      result: Awaited<ReturnType<typeof client.callTool>>,
    ): string => {
      const content = result.content as Array<{ type: string; text?: string }>;
      return content[0]?.text ?? "";
    };

    const created = await client.callTool({
      name: "kanban_create_card",
      arguments: {
        type: "task",
        title: "Verify MCP text visibility",
        description: "Ensure checklist and notes appear in content[0].text.",
        priority: "high",
        tags: ["mcp", "visibility"],
        notes: "Preserve structuredContent for the UI.",
        linkedFiles: ["src/server/mcp.ts", "src/server/formatters.ts"],
        checklist: [
          { id: "c1", text: "Format card_get output", done: true },
          { id: "c2", text: "Format project_get_context output", done: false },
        ],
      },
    });
    expect(created.isError).not.toBe(true);
    const cardId = (
      created.structuredContent as {
        board: { cards: Array<{ id: string; title: string }> };
      }
    ).board.cards.find((c) => c.title === "Verify MCP text visibility")!.id;

    await client.callTool({
      name: "conversation_add_message",
      arguments: {
        cardId,
        authorType: "agent",
        content: "Started verifying text serialization.",
      },
    });
    await client.callTool({
      name: "instruction_queue",
      arguments: {
        taskId: cardId,
        content: "Keep structuredContent intact.",
      },
    });
    const decisionRes = await client.callTool({
      name: "knowledge_propose_decision",
      arguments: {
        title: "Use Markdown sections in MCP text",
        rationale: "Readable for models when structuredContent is hidden",
        proposedBy: "agent",
      },
    });
    const decisionId = (
      decisionRes.structuredContent as { decision: { id: string } }
    ).decision.id;
    await client.callTool({
      name: "knowledge_approve_decision",
      arguments: { decisionId, approvedBy: "david" },
    });

    const cardText = getText(
      await client.callTool({ name: "card_get", arguments: { cardId } }),
    );
    expect(cardText).toContain(
      `Card ${cardId} (task): Verify MCP text visibility`,
    );
    expect(cardText).toContain("Priority: high");
    expect(cardText).toContain("Tags: mcp, visibility");
    expect(cardText).toContain(
      "Ensure checklist and notes appear in content[0].text.",
    );
    expect(cardText).toContain("Preserve structuredContent for the UI.");
    expect(cardText).toContain("- [x] Format card_get output (c1)");
    expect(cardText).toContain("- [ ] Format project_get_context output (c2)");
    expect(cardText).toContain("- src/server/mcp.ts");

    const searchText = getText(
      await client.callTool({
        name: "card_search",
        arguments: { query: "visibility" },
      }),
    );
    expect(searchText).toContain(cardId);
    expect(searchText).toContain("checklist 1/2");
    expect(searchText).toContain("tags: mcp, visibility");

    const contextText = getText(
      await client.callTool({
        name: "project_get_context",
        arguments: { taskId: cardId },
      }),
    );
    expect(contextText).toContain("## Active Task");
    expect(contextText).toContain("- [x] Format card_get output (c1)");
    expect(contextText).toContain("Use Markdown sections in MCP text");
    expect(contextText).toContain("Started verifying text serialization.");
    expect(contextText).toContain("Keep structuredContent intact.");

    const convText = getText(
      await client.callTool({
        name: "conversation_get",
        arguments: { cardId },
      }),
    );
    expect(convText).toContain("Started verifying text serialization.");

    const pendingText = getText(
      await client.callTool({
        name: "instruction_get_pending",
        arguments: {},
      }),
    );
    expect(pendingText).toContain("Keep structuredContent intact.");

    const knowledgeText = getText(
      await client.callTool({
        name: "knowledge_search",
        arguments: { query: "Markdown", includeMessages: true },
      }),
    );
    expect(knowledgeText).toContain("## Decisions");
    expect(knowledgeText).toContain("Use Markdown sections in MCP text");
  });

  it("exposes McpServer initialization instructions, git_get_status text, and queued AgentRun deduplication (DDD-49)", async () => {
    const instructions = client.getInstructions();
    expect(instructions).toBeTruthy();
    expect(instructions).toContain("project_get_context");
    expect(instructions).toContain("agent_start_run");
    expect(instructions).toContain("knowledge_propose_decision");

    const gitRes = await client.callTool({
      name: "git_get_status",
      arguments: {},
    });
    expect(gitRes.isError).not.toBe(true);
    expect((gitRes.content[0] as { text: string }).text).toContain(
      "Git unavailable:",
    );
    expect((gitRes.structuredContent as { available: boolean }).available).toBe(
      false,
    );

    const queuedRes = await client.callTool({
      name: "agent_start_run",
      arguments: {
        taskId: "KBG-01",
        status: "queued",
        autoAdvance: false,
        summary: "Plan: Draft Plan",
      },
    });
    expect(queuedRes.isError).not.toBe(true);
    const queuedRun = (
      queuedRes.structuredContent as { run: { id: string; status: string } }
    ).run;
    expect(queuedRun.status).toBe("queued");

    const promotedRes = await client.callTool({
      name: "agent_start_run",
      arguments: {
        taskId: "KBG-01",
        runId: queuedRun.id,
        summary: "Implementing KBG-01",
      },
    });
    expect(promotedRes.isError).not.toBe(true);
    const promotedRun = (
      promotedRes.structuredContent as { run: { id: string; status: string } }
    ).run;
    expect(promotedRun.id).toBe(queuedRun.id);
    expect(promotedRun.status).toBe("running");

    const completedRes = await client.callTool({
      name: "agent_complete_run",
      arguments: {
        runId: queuedRun.id,
        summary: "Ready for review",
      },
    });
    expect(completedRes.isError).not.toBe(true);

    const cancelledRes = await client.callTool({
      name: "agent_complete_run",
      arguments: {
        runId: queuedRun.id,
        status: "failed",
        summary: "Cancelled from Overview",
        error: "Cancelled from Overview",
        autoAdvance: false,
      },
    });
    expect(cancelledRes.isError).not.toBe(true);
    expect(
      (cancelledRes.structuredContent as { run: { status: string } }).run
        .status,
    ).toBe("failed");
  });

  it("registers kanban_pick_workspace and handles picker results cleanly", async () => {
    const tools = await client.listTools();
    expect(tools.tools.some((t) => t.name === "kanban_pick_workspace")).toBe(
      true,
    );

    const selected = await pickWorkspaceDirectory(
      async () => ({ stdout: "/Users/dev/my-project/\n" }),
      "darwin",
    );
    expect(selected).toEqual({
      path: "/Users/dev/my-project",
      cancelled: false,
    });

    const cancelled = await pickWorkspaceDirectory(async () => {
      const err = new Error("Command failed") as Error & { stderr: string };
      err.stderr = "execution error: User canceled. (-128)";
      throw err;
    }, "darwin");
    expect(cancelled).toEqual({ path: null, cancelled: true });

    await expect(
      pickWorkspaceDirectory(async () => ({ stdout: "" }), "linux"),
    ).rejects.toThrow("only supported on macOS");
  });
});
