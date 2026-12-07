import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APP_RESOURCE_URI, createKanbanMcpServer } from "../src/server/mcp.js";
import { KanbanStore } from "../src/server/store.js";
import { KanbanViewPayloadSchema } from "../src/shared/types.js";

describe("Kanban Gravity MCP Server", () => {
  let tempDir: string;
  let client: Client;
  let closeAll: () => Promise<void>;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kanban-gravity-mcp-"));
    const store = new KanbanStore(tempDir);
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
});
