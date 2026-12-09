import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  GitCommitLink,
  GitModifiedFile,
  GitWorkspaceStatus,
  ProjectCard,
} from "../../shared/types.js";
import { buildSafeEnv } from "../actionRunner.js";
import type { StoreRepository } from "../repositories/StoreRepository.js";
import { KanbanStoreError } from "../store.js";
import type { ActivityService } from "./ActivityService.js";

const execFileAsync = promisify(execFile);

const DEFAULT_GIT_TIMEOUT_MS = 5_000;
const MAX_GIT_OUTPUT_BYTES = 512 * 1024;
const MAX_MODIFIED_FILES = 100;
const MAX_RECENT_COMMITS = 30;
const MAX_CARD_COMMITS = 50;
const MAX_CARD_LINKED_FILES = 30;
const COMMIT_FORMAT = "%H%x1f%h%x1f%s%x1f%an%x1f%cI%x1e";
const HEX_SHA_REGEX = /^[0-9a-fA-F]{4,64}$/;
export const DETACHED_HEAD_LABEL = "HEAD (detached)";

export function isDetachedHeadBranch(
  branch: string | null | undefined,
): boolean {
  return branch === DETACHED_HEAD_LABEL;
}

export interface GetGitStatusOptions {
  commitLimit?: number;
}

export interface LinkGitToCardInput {
  boardId?: string;
  cardId: string;
  branch?: string | null;
  linkCurrentBranch?: boolean;
  commitShas?: string[];
  removeCommitShas?: string[];
  linkModifiedFiles?: boolean;
  files?: string[];
  runId?: string;
  actor?: string;
}

export interface LinkGitToCardResult {
  card: ProjectCard;
  linkedBranch: string | null;
  addedCommits: GitCommitLink[];
  removedCommits: GitCommitLink[];
  addedFiles: string[];
  changed: boolean;
  warnings: string[];
}

export interface GitHeadContext {
  available: boolean;
  branch: string | null;
  headSha: string | null;
}

interface ExecGitResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface ValidatedRepo {
  ok: true;
  workspacePath: string;
}

interface InvalidRepo {
  ok: false;
  workspacePath: string | null;
  error: string;
}

type RepoValidation = ValidatedRepo | InvalidRepo;

function sanitizeBranchName(raw: string): string {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("-") ||
    trimmed.includes("\0") ||
    /[\r\n]/.test(trimmed)
  ) {
    throw new KanbanStoreError(
      "INVALID_INPUT",
      `Invalid Git branch name "${raw}".`,
    );
  }
  return trimmed;
}

function sanitizeCommitSha(raw: string): string {
  const trimmed = raw.trim();
  if (!HEX_SHA_REGEX.test(trimmed)) {
    throw new KanbanStoreError(
      "INVALID_INPUT",
      `Invalid Git commit SHA "${raw}". Expected 4-64 hexadecimal characters.`,
    );
  }
  return trimmed;
}

function isUnbornHeadError(stderr: string): boolean {
  const lower = stderr.toLowerCase();
  return (
    lower.includes("does not have any commits yet") ||
    lower.includes("ambiguous argument 'head'") ||
    lower.includes("needed a single revision") ||
    lower.includes("unknown revision")
  );
}

function parseBranchHeader(header: string): {
  branch: string | null;
  ahead: number;
  behind: number;
} {
  const body = header.startsWith("## ")
    ? header.slice(3).trim()
    : header.trim();
  if (!body || body === "HEAD (no branch)") {
    return { branch: DETACHED_HEAD_LABEL, ahead: 0, behind: 0 };
  }
  if (body.startsWith("No commits yet on ")) {
    return {
      branch: body.slice("No commits yet on ".length).trim() || null,
      ahead: 0,
      behind: 0,
    };
  }
  if (body.startsWith("Initial commit on ")) {
    return {
      branch: body.slice("Initial commit on ".length).trim() || null,
      ahead: 0,
      behind: 0,
    };
  }

  let ahead = 0;
  let behind = 0;
  let branchPart = body;

  const bracketMatch = /\s\[([^\]]+)\]$/.exec(body);
  if (bracketMatch) {
    branchPart = body.slice(0, bracketMatch.index);
    const tracking = bracketMatch[1] ?? "";
    const aheadMatch = /ahead (\d+)/.exec(tracking);
    const behindMatch = /behind (\d+)/.exec(tracking);
    if (aheadMatch?.[1]) ahead = Number.parseInt(aheadMatch[1], 10);
    if (behindMatch?.[1]) behind = Number.parseInt(behindMatch[1], 10);
  }

  const dotsIdx = branchPart.indexOf("...");
  const branch =
    (dotsIdx !== -1 ? branchPart.slice(0, dotsIdx) : branchPart).trim() || null;

  return { branch, ahead, behind };
}

function parsePorcelainStatusZ(raw: string): {
  branch: string | null;
  ahead: number;
  behind: number;
  modifiedFiles: GitModifiedFile[];
} {
  const tokens = raw.split("\0");
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  const modifiedFiles: GitModifiedFile[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry) continue;

    if (entry.startsWith("## ")) {
      const parsed = parseBranchHeader(entry);
      branch = parsed.branch;
      ahead = parsed.ahead;
      behind = parsed.behind;
      continue;
    }

    if (entry.length < 4 || entry[2] !== " ") {
      continue;
    }

    const code = entry.slice(0, 2);
    const filePath = entry.slice(3);

    // Renames and copies emit a second NUL-terminated token for the source path.
    if (code[0] === "R" || code[0] === "C") {
      i += 1;
    }

    if (filePath && modifiedFiles.length < MAX_MODIFIED_FILES) {
      modifiedFiles.push({
        path: filePath,
        status: code.trim() || "M",
      });
    }
  }

  return { branch, ahead, behind, modifiedFiles };
}

function parseCommitRecords(
  raw: string,
  branchName: string | null,
): GitCommitLink[] {
  const commits: GitCommitLink[] = [];
  const records = raw.split("\x1e");

  for (const record of records) {
    const trimmedRecord = record.replace(/^[\r\n]+/, "");
    if (!trimmedRecord) continue;

    const [sha, shortSha, subject, author, committedAtRaw] =
      trimmedRecord.split("\x1f");
    if (!sha || !shortSha || !subject || !committedAtRaw) continue;

    const parsedTime = Date.parse(committedAtRaw);
    if (Number.isNaN(parsedTime)) continue;

    commits.push({
      sha: sha.trim(),
      shortSha: shortSha.trim(),
      subject: subject.trim().slice(0, 300),
      author: (author ?? "").trim().slice(0, 120),
      committedAt: new Date(parsedTime).toISOString(),
      branch: branchName,
    });
  }

  return commits;
}

/**
 * Read-only Git inspection and card/run linking service.
 * Executes `git` exclusively via `execFile("git", args)` with no shell
 * interpreter and sanitized environment variables, scoped to `board.workspacePath`.
 */
export class GitService {
  private readonly repo: StoreRepository;
  private readonly activity: ActivityService;
  private readonly timeoutMs: number;

  constructor(
    repo: StoreRepository,
    activity: ActivityService,
    timeoutMs: number = DEFAULT_GIT_TIMEOUT_MS,
  ) {
    this.repo = repo;
    this.activity = activity;
    this.timeoutMs = timeoutMs;
  }

  private async runGit(cwd: string, args: string[]): Promise<ExecGitResult> {
    for (const arg of args) {
      if (arg.includes("\0")) {
        throw new KanbanStoreError(
          "INVALID_INPUT",
          "Git argument contains invalid NUL byte.",
        );
      }
    }

    try {
      const { stdout, stderr } = await execFileAsync("git", args, {
        cwd,
        env: buildSafeEnv({
          GIT_TERMINAL_PROMPT: "0",
          LC_ALL: "C",
        }),
        timeout: this.timeoutMs,
        maxBuffer: MAX_GIT_OUTPUT_BYTES,
        encoding: "utf8",
        windowsHide: true,
      });
      return { exitCode: 0, stdout, stderr };
    } catch (err) {
      const execErr = err as {
        code?: number | string;
        stdout?: string;
        stderr?: string;
        message?: string;
      };
      if (execErr.code === "ENOENT") {
        throw new KanbanStoreError(
          "GIT_UNAVAILABLE",
          "Git executable was not found in PATH.",
        );
      }
      return {
        exitCode: typeof execErr.code === "number" ? execErr.code : 1,
        stdout: typeof execErr.stdout === "string" ? execErr.stdout : "",
        stderr:
          typeof execErr.stderr === "string"
            ? execErr.stderr
            : (execErr.message ?? "Git command failed"),
      };
    }
  }

  private async validateWorkspace(
    workspacePath: string | null,
  ): Promise<RepoValidation> {
    if (!workspacePath || !workspacePath.trim()) {
      return {
        ok: false,
        workspacePath: null,
        error: "Board has no workspacePath configured.",
      };
    }

    const resolvedPath = path.resolve(workspacePath.trim());
    let stats: Awaited<ReturnType<typeof fs.stat>>;
    try {
      stats = await fs.stat(resolvedPath);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        workspacePath: resolvedPath,
        error: `Workspace path "${resolvedPath}" is not accessible (${detail}).`,
      };
    }

    if (!stats.isDirectory()) {
      return {
        ok: false,
        workspacePath: resolvedPath,
        error: `Workspace path "${resolvedPath}" is not a directory.`,
      };
    }

    const insideRes = await this.runGit(resolvedPath, [
      "rev-parse",
      "--is-inside-work-tree",
    ]);
    if (insideRes.exitCode !== 0 || insideRes.stdout.trim() !== "true") {
      return {
        ok: false,
        workspacePath: resolvedPath,
        error:
          insideRes.stderr.trim() ||
          `Directory "${resolvedPath}" is not a Git repository.`,
      };
    }

    return { ok: true, workspacePath: resolvedPath };
  }

  public async getHeadContextForPath(
    workspacePath: string | null,
  ): Promise<GitHeadContext> {
    try {
      const validation = await this.validateWorkspace(workspacePath);
      if (!validation.ok) {
        return { available: false, branch: null, headSha: null };
      }

      const [symRes, headRes] = await Promise.all([
        this.runGit(validation.workspacePath, [
          "symbolic-ref",
          "--short",
          "HEAD",
        ]),
        this.runGit(validation.workspacePath, [
          "rev-parse",
          "--verify",
          "HEAD",
        ]),
      ]);

      const branch =
        symRes.exitCode === 0
          ? symRes.stdout.trim() || null
          : DETACHED_HEAD_LABEL;
      const headSha =
        headRes.exitCode === 0 ? headRes.stdout.trim() || null : null;

      return { available: true, branch, headSha };
    } catch {
      return { available: false, branch: null, headSha: null };
    }
  }

  private async readRepoStatus(
    cwd: string,
    commitLimit: number,
  ): Promise<GitWorkspaceStatus> {
    const [statusRes, headRes] = await Promise.all([
      this.runGit(cwd, ["status", "--porcelain=v1", "-b", "-z"]),
      this.runGit(cwd, ["rev-parse", "--verify", "HEAD"]),
    ]);

    if (statusRes.exitCode !== 0) {
      return {
        available: false,
        workspacePath: cwd,
        branch: null,
        headSha: null,
        isDirty: false,
        ahead: 0,
        behind: 0,
        modifiedFiles: [],
        recentCommits: [],
        error: statusRes.stderr.trim() || "Failed to read Git status.",
      };
    }

    const parsedStatus = parsePorcelainStatusZ(statusRes.stdout);
    const headSha =
      headRes.exitCode === 0 ? headRes.stdout.trim() || null : null;

    let recentCommits: GitCommitLink[] = [];
    if (headSha && commitLimit > 0) {
      const logRes = await this.runGit(cwd, [
        "log",
        "-n",
        String(commitLimit),
        `--format=${COMMIT_FORMAT}`,
      ]);
      if (logRes.exitCode === 0) {
        recentCommits = parseCommitRecords(logRes.stdout, parsedStatus.branch);
      } else if (!isUnbornHeadError(logRes.stderr)) {
        return {
          available: false,
          workspacePath: cwd,
          branch: parsedStatus.branch,
          headSha,
          isDirty: parsedStatus.modifiedFiles.length > 0,
          ahead: parsedStatus.ahead,
          behind: parsedStatus.behind,
          modifiedFiles: parsedStatus.modifiedFiles,
          recentCommits: [],
          error: logRes.stderr.trim() || "Failed to read Git commit history.",
        };
      }
    }

    return {
      available: true,
      workspacePath: cwd,
      branch: parsedStatus.branch,
      headSha,
      isDirty: parsedStatus.modifiedFiles.length > 0,
      ahead: parsedStatus.ahead,
      behind: parsedStatus.behind,
      modifiedFiles: parsedStatus.modifiedFiles,
      recentCommits,
      error: null,
    };
  }

  public async getWorkspaceStatus(
    boardId?: string,
    options?: GetGitStatusOptions,
  ): Promise<GitWorkspaceStatus> {
    const data = await this.repo.read();
    const board = this.repo.resolveBoard(data, boardId);
    const limit = Math.max(
      1,
      Math.min(options?.commitLimit ?? 15, MAX_RECENT_COMMITS),
    );

    const validation = await this.validateWorkspace(board.workspacePath);
    if (!validation.ok) {
      return {
        available: false,
        workspacePath: validation.workspacePath,
        branch: null,
        headSha: null,
        isDirty: false,
        ahead: 0,
        behind: 0,
        modifiedFiles: [],
        recentCommits: [],
        error: validation.error,
      };
    }

    return this.readRepoStatus(validation.workspacePath, limit);
  }

  private async resolveCommitFromRepo(
    cwd: string,
    shaInput: string,
    branchName: string | null,
  ): Promise<GitCommitLink> {
    const sanitizedSha = sanitizeCommitSha(shaInput);
    const logRes = await this.runGit(cwd, [
      "log",
      "-1",
      `--format=${COMMIT_FORMAT}`,
      sanitizedSha,
      "--",
    ]);
    if (logRes.exitCode !== 0) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        `Commit "${sanitizedSha}" was not found in repository (${logRes.stderr.trim() || "git log failed"}).`,
      );
    }

    const parsed = parseCommitRecords(logRes.stdout, branchName);
    const commit = parsed[0];
    if (!commit) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        `Commit "${sanitizedSha}" could not be parsed.`,
      );
    }
    return commit;
  }

  public async linkGitToCard(
    input: LinkGitToCardInput,
  ): Promise<LinkGitToCardResult> {
    const initialData = await this.repo.read();
    const initialBoard = this.repo.resolveBoard(initialData, input.boardId);
    const existingCard = initialBoard.cards.find((c) => c.id === input.cardId);
    if (!existingCard) {
      throw new KanbanStoreError(
        "CARD_NOT_FOUND",
        `Card "${input.cardId}" not found in board "${initialBoard.name}".`,
      );
    }
    if (existingCard.type !== "task") {
      throw new KanbanStoreError(
        "INVALID_CARD_TYPE",
        `Git context can only be linked to task cards (got "${existingCard.type}").`,
      );
    }
    if (existingCard.archivedAt !== null) {
      throw new KanbanStoreError(
        "INVALID_STATE",
        `Cannot link Git context to archived task "${existingCard.id}".`,
      );
    }

    if (input.branch !== undefined && input.branch !== null) {
      sanitizeBranchName(input.branch);
    }
    const sanitizedRemoveShas = (input.removeCommitShas ?? []).map((sha) =>
      sanitizeCommitSha(sha).toLowerCase(),
    );

    const needsRepoInspection =
      Boolean(input.linkCurrentBranch) ||
      Boolean(input.linkModifiedFiles) ||
      (input.commitShas !== undefined && input.commitShas.length > 0);

    let repoStatus: GitWorkspaceStatus | null = null;
    const resolvedCommits: GitCommitLink[] = [];

    if (needsRepoInspection) {
      const validation = await this.validateWorkspace(
        initialBoard.workspacePath,
      );
      if (!validation.ok) {
        throw new KanbanStoreError("GIT_UNAVAILABLE", validation.error);
      }

      repoStatus = await this.readRepoStatus(validation.workspacePath, 10);
      if (!repoStatus.available) {
        throw new KanbanStoreError(
          "GIT_UNAVAILABLE",
          repoStatus.error ?? "Git repository is unavailable.",
        );
      }

      const branchForCommits =
        input.branch !== undefined && input.branch !== null
          ? sanitizeBranchName(input.branch)
          : repoStatus.branch && !isDetachedHeadBranch(repoStatus.branch)
            ? repoStatus.branch
            : null;

      for (const sha of input.commitShas ?? []) {
        const commit = await this.resolveCommitFromRepo(
          validation.workspacePath,
          sha,
          branchForCommits,
        );
        resolvedCommits.push(commit);
      }
    }

    return this.repo.update((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      const card = board.cards.find((c) => c.id === input.cardId);
      if (!card) {
        throw new KanbanStoreError(
          "CARD_NOT_FOUND",
          `Card "${input.cardId}" not found in board "${board.name}".`,
        );
      }
      if (card.type !== "task") {
        throw new KanbanStoreError(
          "INVALID_CARD_TYPE",
          `Git context can only be linked to task cards (got "${card.type}").`,
        );
      }
      if (card.archivedAt !== null) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          `Cannot link Git context to archived task "${card.id}".`,
        );
      }

      const now = new Date().toISOString();
      const warnings: string[] = [];
      const previousBranch = card.gitBranch;
      let linkedBranch: string | null = card.gitBranch;

      if (input.branch !== undefined) {
        linkedBranch =
          input.branch === null ? null : sanitizeBranchName(input.branch);
        card.gitBranch = linkedBranch;
      } else if (input.linkCurrentBranch && repoStatus?.branch) {
        if (isDetachedHeadBranch(repoStatus.branch)) {
          warnings.push(
            "Skipped branch linking: repository is in detached HEAD state.",
          );
        } else {
          linkedBranch = repoStatus.branch;
          card.gitBranch = linkedBranch;
        }
      }
      const branchChanged = card.gitBranch !== previousBranch;

      const removedCommits: GitCommitLink[] = [];
      if (sanitizedRemoveShas.length > 0) {
        const kept: GitCommitLink[] = [];
        for (const commit of card.gitCommits) {
          const shaLower = commit.sha.toLowerCase();
          const shouldRemove = sanitizedRemoveShas.some(
            (target) => shaLower === target || shaLower.startsWith(target),
          );
          if (shouldRemove) {
            removedCommits.push(commit);
          } else {
            kept.push(commit);
          }
        }
        if (removedCommits.length > 0) {
          card.gitCommits = kept;
        }
      }

      const existingShas = new Set(card.gitCommits.map((c) => c.sha));
      const addedCommits: GitCommitLink[] = [];
      let skippedCommitsDueToCap = 0;
      for (const commit of resolvedCommits) {
        if (existingShas.has(commit.sha)) continue;
        if (card.gitCommits.length >= MAX_CARD_COMMITS) {
          skippedCommitsDueToCap += 1;
          continue;
        }
        existingShas.add(commit.sha);
        card.gitCommits.unshift(commit);
        addedCommits.push(commit);
      }
      if (skippedCommitsDueToCap > 0) {
        warnings.push(
          `Card commit limit (${MAX_CARD_COMMITS}) reached; ${skippedCommitsDueToCap} commit(s) not linked.`,
        );
      }

      const candidateFiles: string[] = [];
      if (input.linkModifiedFiles && repoStatus) {
        for (const mod of repoStatus.modifiedFiles) {
          candidateFiles.push(mod.path);
        }
        if (repoStatus.modifiedFiles.length >= MAX_MODIFIED_FILES) {
          warnings.push(
            `Working tree modified-file inspection capped at ${MAX_MODIFIED_FILES} files.`,
          );
        }
      }
      if (input.files) {
        for (const f of input.files) {
          const trimmed = f.trim();
          if (trimmed && !trimmed.includes("\0") && trimmed.length <= 500) {
            candidateFiles.push(trimmed);
          }
        }
      }

      const existingFiles = new Set(card.linkedFiles);
      const addedFiles: string[] = [];
      let skippedFilesDueToCap = 0;
      for (const filePath of candidateFiles) {
        if (existingFiles.has(filePath)) continue;
        if (card.linkedFiles.length >= MAX_CARD_LINKED_FILES) {
          skippedFilesDueToCap += 1;
          continue;
        }
        existingFiles.add(filePath);
        card.linkedFiles.push(filePath);
        addedFiles.push(filePath);
      }
      if (skippedFilesDueToCap > 0) {
        warnings.push(
          `Card linked-files limit (${MAX_CARD_LINKED_FILES}) reached; ${skippedFilesDueToCap} file(s) not linked.`,
        );
      }

      let runChanged = false;
      if (input.runId) {
        const run = board.agentRuns.find(
          (r) => r.id === input.runId && r.taskId === card.id,
        );
        if (!run) {
          throw new KanbanStoreError(
            "AGENT_RUN_NOT_FOUND",
            `AgentRun "${input.runId}" not found for task "${card.id}".`,
          );
        }
        if (
          linkedBranch &&
          !isDetachedHeadBranch(linkedBranch) &&
          run.gitBranch !== linkedBranch
        ) {
          run.gitBranch = linkedBranch;
          runChanged = true;
        }
        const latestSha =
          addedCommits[0]?.sha ??
          resolvedCommits[0]?.sha ??
          repoStatus?.headSha ??
          null;
        if (latestSha && run.gitCommitSha !== latestSha) {
          run.gitCommitSha = latestSha;
          runChanged = true;
        }
        const existingRunFiles = new Set(run.touchedFiles);
        for (const filePath of addedFiles) {
          if (run.touchedFiles.length >= 100) break;
          if (!existingRunFiles.has(filePath)) {
            existingRunFiles.add(filePath);
            run.touchedFiles.push(filePath);
            runChanged = true;
          }
        }
      }

      const changed =
        branchChanged ||
        addedCommits.length > 0 ||
        removedCommits.length > 0 ||
        addedFiles.length > 0 ||
        runChanged;

      if (changed) {
        card.updatedAt = now;
        board.updatedAt = now;

        const payload: Record<string, string | number | boolean | null> = {
          branch: linkedBranch,
          addedCommits: addedCommits.length,
          addedFiles: addedFiles.length,
        };
        if (removedCommits.length > 0) {
          payload["removedCommits"] = removedCommits.length;
        }

        this.activity.appendEvent(
          board,
          {
            cardId: card.id,
            eventType: "CardGitLinked",
            actor: input.actor?.trim() || "user",
            payload,
          },
          now,
        );
      }

      return {
        card,
        linkedBranch,
        addedCommits,
        removedCommits,
        addedFiles,
        changed,
        warnings,
      };
    });
  }
}
