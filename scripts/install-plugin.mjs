#!/usr/bin/env node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const PLUGIN_SRC = path.join(ROOT_DIR, "plugin");
const DIST_SRC = path.join(ROOT_DIR, "dist");
const DEFAULT_TARGET = path.join(
  os.homedir(),
  ".gemini",
  "config",
  "plugins",
  "kanban-gravity",
);

function parseTargetDir(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg && arg.startsWith("--target=")) {
      return path.resolve(arg.slice("--target=".length));
    }
    if (arg === "--target" && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
  }
  return DEFAULT_TARGET;
}

async function assertExists(targetPath, hint) {
  try {
    await fs.access(targetPath);
  } catch {
    throw new Error(`Missing required path "${targetPath}". ${hint}`);
  }
}

async function main() {
  const targetDir = parseTargetDir(process.argv.slice(2));

  await assertExists(
    path.join(DIST_SRC, "server", "index.js"),
    'Run "pnpm run build" first.',
  );
  await assertExists(
    path.join(DIST_SRC, "ui", "index.html"),
    'Run "pnpm run build" first.',
  );
  await assertExists(
    path.join(ROOT_DIR, "node_modules"),
    'Run "pnpm install" first.',
  );

  await fs.mkdir(targetDir, { recursive: true });

  // Copy static plugin bundle files
  await fs.cp(PLUGIN_SRC, targetDir, { recursive: true, force: true });

  // Copy compiled server & single-file UI
  const targetDist = path.join(targetDir, "dist");
  await fs.rm(targetDist, { recursive: true, force: true });
  await fs.cp(DIST_SRC, targetDist, { recursive: true, force: true });

  // Copy package.json for ESM resolution ("type": "module")
  await fs.copyFile(
    path.join(ROOT_DIR, "package.json"),
    path.join(targetDir, "package.json"),
  );

  // Ensure launcher script is executable
  const launcherPath = path.join(targetDir, "bin", "kanban-server");
  await fs.chmod(launcherPath, 0o755);

  // Symlink node_modules so the installed plugin resolves runtime deps cleanly
  const targetNodeModules = path.join(targetDir, "node_modules");
  await fs.rm(targetNodeModules, { recursive: true, force: true });
  await fs.symlink(
    path.join(ROOT_DIR, "node_modules"),
    targetNodeModules,
    "dir",
  );

  process.stdout.write(`Installed Kanban Gravity plugin to: ${targetDir}\n`);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[install-plugin] Error: ${message}\n`);
  process.exit(1);
});
