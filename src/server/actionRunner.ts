import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

export interface ShellExecutionRequest {
  command: string;
  cwd: string;
  timeoutMs: number;
  env?: Record<string, string>;
}

export interface ShellExecutionResult {
  exitCode: number | null;
  timedOut: boolean;
  output: string;
  durationMs: number;
}

const MAX_OUTPUT_BYTES = 64 * 1024;

export class ActionRunnerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionRunnerError";
  }
}

export async function executeShellAction(
  request: ShellExecutionRequest,
): Promise<ShellExecutionResult> {
  const trimmedCommand = request.command.trim();
  if (!trimmedCommand) {
    throw new ActionRunnerError("Shell command cannot be empty.");
  }

  const resolvedCwd = path.resolve(request.cwd);
  let stats: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stats = await fs.stat(resolvedCwd);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ActionRunnerError(
      `Workspace path "${resolvedCwd}" is not accessible (${detail}). Update the board's workspacePath in settings.`,
    );
  }

  if (!stats.isDirectory()) {
    throw new ActionRunnerError(
      `Workspace path "${resolvedCwd}" is not a directory. Set a valid project folder in board settings.`,
    );
  }

  const startedAt = Date.now();
  const shellBin = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
  const shellArgs =
    process.platform === "win32"
      ? ["/c", trimmedCommand]
      : ["-c", trimmedCommand];

  return new Promise<ShellExecutionResult>((resolve, reject) => {
    const child = spawn(shellBin, shellArgs, {
      cwd: resolvedCwd,
      env: {
        ...process.env,
        ...(request.env ?? {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let truncated = false;
    let timedOut = false;

    const appendChunk = (chunk: Buffer): void => {
      if (truncated) {
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - totalBytes;
      if (chunk.length <= remaining) {
        chunks.push(chunk);
        totalBytes += chunk.length;
      } else {
        chunks.push(chunk.subarray(0, remaining));
        totalBytes = MAX_OUTPUT_BYTES;
        truncated = true;
      }
    };

    child.stdout.on("data", (data: Buffer) => appendChunk(data));
    child.stderr.on("data", (data: Buffer) => appendChunk(data));

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!child.killed) {
          child.kill("SIGKILL");
        }
      }, 2_000).unref();
    }, request.timeoutMs);

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(
        new ActionRunnerError(`Failed to spawn shell command: ${err.message}`),
      );
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      const durationMs = Date.now() - startedAt;
      let output = Buffer.concat(chunks).toString("utf8");
      if (truncated) {
        output += "\n\n[Output truncated at 64 KiB]";
      }
      if (timedOut) {
        output += `\n\n[Command timed out after ${request.timeoutMs} ms]`;
      }
      resolve({
        exitCode: code,
        timedOut,
        output: output.trim(),
        durationMs,
      });
    });
  });
}
