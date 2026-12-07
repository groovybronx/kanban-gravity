import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ActionRunnerError,
  executeShellAction,
} from "../src/server/actionRunner.js";

describe("executeShellAction", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-runner-"),
    );
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("executes a command in cwd and returns stdout with exit code 0", async () => {
    const result = await executeShellAction({
      command: "printf 'hello-kanban'",
      cwd: tempDir,
      timeoutMs: 5_000,
    });
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.output).toBe("hello-kanban");
  });

  it("reports non-zero exit codes without throwing", async () => {
    const result = await executeShellAction({
      command: "echo 'failing step' >&2; exit 3",
      cwd: tempDir,
      timeoutMs: 5_000,
    });
    expect(result.exitCode).toBe(3);
    expect(result.timedOut).toBe(false);
    expect(result.output).toContain("failing step");
  });

  it("enforces timeout on long-running commands", async () => {
    const result = await executeShellAction({
      command: "sleep 3",
      cwd: tempDir,
      timeoutMs: 250,
    });
    expect(result.timedOut).toBe(true);
    expect(result.output).toContain("timed out");
  });

  it("rejects inaccessible workspace paths loudly", async () => {
    await expect(
      executeShellAction({
        command: "echo ok",
        cwd: path.join(tempDir, "does-not-exist"),
        timeoutMs: 2_000,
      }),
    ).rejects.toThrow(ActionRunnerError);
  });
});
