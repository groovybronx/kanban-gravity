import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

export interface ShellExecutionRequest {
  command: string;
  cwd: string;
  timeoutMs: number;
  env?: Record<string, string>;
  /** Grace period in ms between SIGTERM and SIGKILL on timeout (default 2000). */
  killGraceMs?: number;
}

export interface ShellExecutionResult {
  exitCode: number | null;
  timedOut: boolean;
  output: string;
  durationMs: number;
}

const MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_KILL_GRACE_MS = 2_000;

const SAFE_ENV_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TMPDIR",
  "TEMP",
  "TMP",
  "TZ",
  "SYSTEMROOT",
  "COMSPEC",
  "PATHEXT",
  "WINDIR",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
] as const;

function buildSafeEnv(
  extraEnv?: Record<string, string>,
): Record<string, string> {
  const filtered: Record<string, string> = {};
  for (const key of SAFE_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) {
      filtered[key] = value;
    }
  }
  if (extraEnv) {
    for (const [key, value] of Object.entries(extraEnv)) {
      filtered[key] = value;
    }
  }
  return filtered;
}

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
  const isWindows = process.platform === "win32";
  const shellBin = isWindows ? "cmd.exe" : "/bin/sh";
  const shellArgs = isWindows ? ["/c", trimmedCommand] : ["-c", trimmedCommand];
  const killGraceMs = request.killGraceMs ?? DEFAULT_KILL_GRACE_MS;

  return new Promise<ShellExecutionResult>((resolve, reject) => {
    const child = spawn(shellBin, shellArgs, {
      cwd: resolvedCwd,
      env: buildSafeEnv(request.env),
      detached: !isWindows,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let truncated = false;
    let timedOut = false;
    let closed = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const signalChildOrGroup = (signal: NodeJS.Signals): void => {
      try {
        if (!isWindows && child.pid !== undefined) {
          process.kill(-child.pid, signal);
        } else {
          child.kill(signal);
        }
      } catch {
        // Process or process group may already have exited (ESRCH).
      }
    };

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
      signalChildOrGroup("SIGTERM");
      killTimer = setTimeout(() => {
        if (!closed) {
          signalChildOrGroup("SIGKILL");
        }
      }, killGraceMs);
      killTimer.unref();
    }, request.timeoutMs);

    child.on("error", (err) => {
      closed = true;
      clearTimeout(timer);
      if (killTimer) {
        clearTimeout(killTimer);
      }
      reject(
        new ActionRunnerError(`Failed to spawn shell command: ${err.message}`),
      );
    });

    child.on("close", (code) => {
      closed = true;
      clearTimeout(timer);
      if (killTimer) {
        clearTimeout(killTimer);
      }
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
