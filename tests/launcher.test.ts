import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

const LAUNCHER_SRC = path.resolve("plugin/bin/kanban-server");

async function setupMockPluginEnv(options: {
  dirName: string;
  reportedNodeVersion: string;
}) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), `kg-launcher-${options.dirName}-`),
  );
  const binDir = path.join(root, "bin with spaces");
  const distDir = path.join(root, "dist", "server");
  const nodeDir = path.join(root, "node with spaces");

  await fs.mkdir(binDir, { recursive: true });
  await fs.mkdir(distDir, { recursive: true });
  await fs.mkdir(nodeDir, { recursive: true });

  const launcherPath = path.join(binDir, "kanban-server");
  await fs.copyFile(LAUNCHER_SRC, launcherPath);
  await fs.chmod(launcherPath, 0o755);

  const serverEntry = path.join(distDir, "index.js");
  await fs.writeFile(serverEntry, "// mock server entry\n", "utf8");

  const markerFile = path.join(root, "server-started.txt");
  const mockNodePath = path.join(nodeDir, "node");
  await fs.writeFile(
    mockNodePath,
    `#!/usr/bin/env bash
if [ "$1" = "-e" ]; then
  printf '%s' "${options.reportedNodeVersion}"
  exit 0
fi
printf '%s\n' "$*" > "${markerFile}"
exit 0
`,
    "utf8",
  );
  await fs.chmod(mockNodePath, 0o755);

  return { root, launcherPath, nodeDir, markerFile };
}

describe("plugin/bin/kanban-server Node.js version guard", () => {
  it("refuses to start when Node.js is below 22.13.0 (e.g. 20.18.0)", async () => {
    const env = await setupMockPluginEnv({
      dirName: "old-node",
      reportedNodeVersion: "20.18.0",
    });
    try {
      let exitCode = 0;
      let stderr = "";
      try {
        await execFileAsync(
          "bash",
          [env.launcherPath, "--data-dir=/tmp/test"],
          {
            env: { ...process.env, PATH: `${env.nodeDir}:/usr/bin:/bin` },
          },
        );
      } catch (err) {
        const execErr = err as { code?: number; stderr?: string };
        exitCode = execErr.code ?? 1;
        stderr = execErr.stderr ?? "";
      }

      expect(exitCode).toBe(1);
      expect(stderr).toContain("v20.18.0");
      expect(stderr).toContain("22.13.0");
      expect(stderr).toContain("Fix:");
      await expect(fs.access(env.markerFile)).rejects.toThrow();
    } finally {
      await fs.rm(env.root, { recursive: true, force: true });
    }
  });

  it("refuses to start when Node.js is 22.12.9", async () => {
    const env = await setupMockPluginEnv({
      dirName: "minor-too-low",
      reportedNodeVersion: "22.12.9",
    });
    try {
      let exitCode = 0;
      let stderr = "";
      try {
        await execFileAsync("bash", [env.launcherPath], {
          env: { ...process.env, PATH: `${env.nodeDir}:/usr/bin:/bin` },
        });
      } catch (err) {
        const execErr = err as { code?: number; stderr?: string };
        exitCode = execErr.code ?? 1;
        stderr = execErr.stderr ?? "";
      }

      expect(exitCode).toBe(1);
      expect(stderr).toContain("v22.12.9");
      expect(stderr).toContain("22.13.0");
      await expect(fs.access(env.markerFile)).rejects.toThrow();
    } finally {
      await fs.rm(env.root, { recursive: true, force: true });
    }
  });

  it("starts cleanly with Node.js >= 22.13.0 even when paths contain spaces", async () => {
    const env = await setupMockPluginEnv({
      dirName: "space path",
      reportedNodeVersion: "22.13.0",
    });
    try {
      await execFileAsync(
        "bash",
        [env.launcherPath, "--data-dir=/tmp/my data"],
        {
          env: { ...process.env, PATH: `${env.nodeDir}:/usr/bin:/bin` },
        },
      );

      const started = await fs.readFile(env.markerFile, "utf8");
      expect(started).toContain("dist/server/index.js");
      expect(started).toContain("--data-dir=/tmp/my data");
    } finally {
      await fs.rm(env.root, { recursive: true, force: true });
    }
  });
});
