#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createKanbanMcpServer } from "./mcp.js";
import { SqliteRepository } from "./repositories/SqliteRepository.js";
import { KanbanStore } from "./store.js";

function parseStorageArg(argv: string[]): "sqlite" | "json" {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg.startsWith("--storage=")) {
      const value = arg.slice("--storage=".length).trim().toLowerCase();
      if (value === "json" || value === "sqlite") return value;
    }
    if (arg === "--storage") {
      const next = argv[i + 1]?.trim().toLowerCase();
      if (next === "json" || next === "sqlite") return next;
    }
  }
  const envStorage = process.env["KANBAN_STORAGE"]?.trim().toLowerCase();
  if (envStorage === "json" || envStorage === "sqlite") {
    return envStorage;
  }
  return "sqlite";
}

function parseDataDirArg(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg.startsWith("--data-dir=")) {
      const value = arg.slice("--data-dir=".length).trim();
      if (value) return value;
    }
    if (arg.startsWith("--data_dir=")) {
      const value = arg.slice("--data_dir=".length).trim();
      if (value) return value;
    }
    if (arg === "--data-dir" || arg === "--data_dir") {
      const next = argv[i + 1]?.trim();
      if (next) return next;
    }
  }
  const envDir = process.env["KANBAN_DATA_DIR"]?.trim();
  if (envDir) {
    return envDir;
  }
  return path.resolve(process.cwd(), ".local-data");
}

async function loadAppHtml(): Promise<string> {
  const overridePath = process.env["KANBAN_APP_HTML"]?.trim();
  const htmlPath = overridePath
    ? path.resolve(overridePath)
    : path.resolve(import.meta.dirname, "../ui/index.html");

  try {
    const html = await fs.readFile(htmlPath, "utf8");
    if (!html.trim()) {
      throw new Error(`UI bundle at "${htmlPath}" is empty.`);
    }
    return html;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to load Kanban Gravity UI bundle from "${htmlPath}": ${message}. Run "pnpm run build" first.`,
    );
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dataDir = parseDataDirArg(args);
  const storageMode = parseStorageArg(args);
  const sqliteRepo =
    storageMode === "sqlite" ? new SqliteRepository(dataDir) : undefined;
  const store = sqliteRepo ?? new KanbanStore(dataDir);
  const server = createKanbanMcpServer({
    store,
    resolveAppHtml: loadAppHtml,
  });

  if (sqliteRepo) {
    const shutdown = () => {
      sqliteRepo.close();
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err: unknown) => {
  const message =
    err instanceof Error ? (err.stack ?? err.message) : String(err);
  process.stderr.write(`[kanban-gravity] Fatal startup error: ${message}\n`);
  process.exit(1);
});
