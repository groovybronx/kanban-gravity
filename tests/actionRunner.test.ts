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

  it("rejects empty shell commands", async () => {
    await expect(
      executeShellAction({
        command: "   ",
        cwd: tempDir,
        timeoutMs: 2_000,
      }),
    ).rejects.toThrow(ActionRunnerError);
  });

  it("filters arbitrary process.env secrets while passing KANBAN_* env vars", async () => {
    const previousSecret = process.env.KANBAN_TEST_SECRET;
    process.env.KANBAN_TEST_SECRET = "super-secret-token";
    try {
      const result = await executeShellAction({
        command:
          'printf "secret=%s|card=%s" "${KANBAN_TEST_SECRET:-}" "${KANBAN_CARD_ID:-}"',
        cwd: tempDir,
        timeoutMs: 5_000,
        env: {
          KANBAN_CARD_ID: "KAN-42",
        },
      });
      expect(result.exitCode).toBe(0);
      expect(result.output).toBe("secret=|card=KAN-42");
    } finally {
      if (previousSecret === undefined) {
        delete process.env.KANBAN_TEST_SECRET;
      } else {
        process.env.KANBAN_TEST_SECRET = previousSecret;
      }
    }
  });

  it("force-kills SIGTERM-ignoring process groups on timeout", async () => {
    const result = await executeShellAction({
      command: "trap '' TERM; sleep 5",
      cwd: tempDir,
      timeoutMs: 150,
      killGraceMs: 150,
    });
    expect(result.timedOut).toBe(true);
    expect(result.durationMs).toBeLessThan(2_500);
    expect(result.output).toContain("timed out");
  });
});
