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
const MAX_LINKED_FILE_PATH_LENGTH = 500;
const COMMIT_FORMAT = "%H%x00%s%x00%an%x00%cI";
const HEX_SHA_REGEX = /^[0-9a-fA-F]{4,64}$/;
const FULL_HEX_SHA_REGEX = /^[0-9a-fA-F]{40,64}$/;
const NULL_DEVICE = process.platform === "win32" ? "NUL" : "/dev/null";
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
  expectedBranch?: string | null;
  expectedWorkspacePath?: string | null;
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
  workspacePath: string | null;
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
  repoRoot: string;
  relativeSubdir: string;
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

function rebaseRepoPathToSubdir(
  repoRelativePath: string,
  relativeSubdir: string,
): string | null {
  if (!relativeSubdir) {
    return repoRelativePath;
  }
  const prefix = `${relativeSubdir}/`;
  if (repoRelativePath.startsWith(prefix)) {
    const rebased = repoRelativePath.slice(prefix.length);
    return rebased || null;
  }
  if (repoRelativePath === relativeSubdir) {
    return ".";
  }
  return null;
}

function parsePorcelainStatusZ(
  raw: string,
  relativeSubdir: string,
): {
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
    const rawPath = entry.slice(3);

    // Renames and copies emit a second NUL-terminated token for the source path.
    if (code[0] === "R" || code[0] === "C") {
      i += 1;
    }

    const scopedPath = rawPath
      ? rebaseRepoPathToSubdir(rawPath, relativeSubdir)
      : null;
    if (
      scopedPath &&
      scopedPath.length <= MAX_LINKED_FILE_PATH_LENGTH &&
      scopedPath.trim().length > 0 &&
      modifiedFiles.length < MAX_MODIFIED_FILES
    ) {
      modifiedFiles.push({
        path: scopedPath,
        status: code.trim() || "M",
      });
    }
  }

  return { branch, ahead, behind, modifiedFiles };
}

function parseCommitRecordsZ(
  raw: string,
  branchName: string | null,
): GitCommitLink[] {
  const commits: GitCommitLink[] = [];
  const tokens = raw.split("\0");

  for (let i = 0; i + 3 < tokens.length; i += 4) {
    const sha = (tokens[i] ?? "").replace(/^[\r\n]+/, "").trim();
    if (!sha) continue;
    if (!FULL_HEX_SHA_REGEX.test(sha)) continue;

    const rawSubject = (tokens[i + 1] ?? "").trim();
    const author = (tokens[i + 2] ?? "").trim().slice(0, 120);
    const committedAtRaw = (tokens[i + 3] ?? "").trim();
    const parsedTime = Date.parse(committedAtRaw);
    if (Number.isNaN(parsedTime)) continue;

    commits.push({
      sha,
      shortSha: sha.slice(0, 7),
      subject: (rawSubject || "(no commit message)").slice(0, 300),
      author,
      committedAt: new Date(parsedTime).toISOString(),
      branch:
        branchName && !isDetachedHeadBranch(branchName) ? branchName : null,
    });
  }

  return commits;
}

/**
 * Read-only Git inspection and card/run linking service.
 * Executes `git` exclusively via `execFile("git", args)` with no shell
 * interpreter, isolated Git configuration, no optional locks, and strict
 * scoping to `board.workspacePath`.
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

    const safeArgs = [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "-c",
      `core.hooksPath=${NULL_DEVICE}`,
      ...args,
    ];

    try {
      const { stdout, stderr } = await execFileAsync("git", safeArgs, {
        cwd,
        env: buildSafeEnv({
          GIT_TERMINAL_PROMPT: "0",
          GIT_CONFIG_GLOBAL: NULL_DEVICE,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_OPTIONAL_LOCKS: "0",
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

    const [insideRes, topLevelRes] = await Promise.all([
      this.runGit(resolvedPath, ["rev-parse", "--is-inside-work-tree"]),
      this.runGit(resolvedPath, ["rev-parse", "--show-toplevel"]),
    ]);
    if (
      insideRes.exitCode !== 0 ||
      insideRes.stdout.trim() !== "true" ||
      topLevelRes.exitCode !== 0 ||
      !topLevelRes.stdout.trim()
    ) {
      return {
        ok: false,
        workspacePath: resolvedPath,
        error:
          insideRes.stderr.trim() ||
          topLevelRes.stderr.trim() ||
          `Directory "${resolvedPath}" is not a Git repository.`,
      };
    }

    const [realWorkspace, realRepoRoot] = await Promise.all([
      fs.realpath(resolvedPath).catch(() => resolvedPath),
      fs
        .realpath(topLevelRes.stdout.trim())
        .catch(() => topLevelRes.stdout.trim()),
    ]);

    const rawRel = path.relative(realRepoRoot, realWorkspace);
    const relativeSubdir =
      !rawRel || rawRel === "." ? "" : rawRel.split(path.sep).join("/");

    return {
      ok: true,
      workspacePath: resolvedPath,
      repoRoot: realRepoRoot,
      relativeSubdir,
    };
  }

  private async readHeadContext(cwd: string): Promise<{
    branch: string | null;
    isDetached: boolean;
    headSha: string | null;
  }> {
    const [symRes, headRes] = await Promise.all([
      this.runGit(cwd, ["symbolic-ref", "--short", "HEAD"]),
      this.runGit(cwd, ["rev-parse", "--verify", "HEAD"]),
    ]);

    const isDetached = symRes.exitCode !== 0;
    const branch = isDetached ? null : symRes.stdout.trim() || null;
    const headSha =
      headRes.exitCode === 0 ? headRes.stdout.trim() || null : null;

    return { branch, isDetached, headSha };
  }

  public async getHeadContextForPath(
    workspacePath: string | null,
  ): Promise<GitHeadContext> {
    try {
      const validation = await this.validateWorkspace(workspacePath);
      if (!validation.ok) {
        return {
          available: false,
          workspacePath: validation.workspacePath,
          branch: null,
          headSha: null,
        };
      }

      const head = await this.readHeadContext(validation.workspacePath);
      return {
        available: true,
        workspacePath: validation.workspacePath,
        branch: head.branch,
        headSha: head.headSha,
      };
    } catch {
      return {
        available: false,
        workspacePath: null,
        branch: null,
        headSha: null,
      };
    }
  }

  private async readRepoStatus(
    repo: ValidatedRepo,
    commitLimit: number,
  ): Promise<GitWorkspaceStatus> {
    const cwd = repo.workspacePath;
    const [statusRes, headRes] = await Promise.all([
      this.runGit(cwd, [
        "status",
        "--porcelain=v1",
        "-b",
        "-z",
        "--untracked-files=all",
        "--",
        ".",
      ]),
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

    const parsedStatus = parsePorcelainStatusZ(
      statusRes.stdout,
      repo.relativeSubdir,
    );
    const headSha =
      headRes.exitCode === 0 ? headRes.stdout.trim() || null : null;

    let recentCommits: GitCommitLink[] = [];
    if (headSha && commitLimit > 0) {
      const logRes = await this.runGit(cwd, [
        "log",
        "-n",
        String(commitLimit),
        "-z",
        `--format=${COMMIT_FORMAT}`,
      ]);
      if (logRes.exitCode === 0) {
        recentCommits = parseCommitRecordsZ(logRes.stdout, parsedStatus.branch);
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

    return this.readRepoStatus(validation, limit);
  }

  private async resolveCommitFromRepo(
    cwd: string,
    shaInput: string,
    branchName: string | null,
  ): Promise<GitCommitLink> {
    const sanitizedSha = sanitizeCommitSha(shaInput);
    const revRes = await this.runGit(cwd, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${sanitizedSha}^{commit}`,
    ]);
    if (revRes.exitCode !== 0) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        `Commit "${sanitizedSha}" was not found or is ambiguous (${revRes.stderr.trim() || "git rev-parse failed"}).`,
      );
    }

    const resolvedSha = revRes.stdout.trim();
    if (!resolvedSha.toLowerCase().startsWith(sanitizedSha.toLowerCase())) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        `Input "${sanitizedSha}" resolved to ref "${resolvedSha}", not a matching commit object ID.`,
      );
    }

    const logRes = await this.runGit(cwd, [
      "log",
      "-1",
      "-z",
      `--format=${COMMIT_FORMAT}`,
      resolvedSha,
      "--",
    ]);
    if (logRes.exitCode !== 0) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        `Commit "${resolvedSha}" could not be inspected (${logRes.stderr.trim() || "git log failed"}).`,
      );
    }

    const parsed = parseCommitRecordsZ(logRes.stdout, branchName);
    const commit = parsed[0];
    if (!commit) {
      throw new KanbanStoreError(
        "INVALID_INPUT",
        `Commit "${resolvedSha}" could not be parsed.`,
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

    if (
      input.expectedWorkspacePath !== undefined &&
      path.resolve(initialBoard.workspacePath?.trim() || "") !==
        path.resolve(input.expectedWorkspacePath?.trim() || "")
    ) {
      throw new KanbanStoreError(
        "INVALID_STATE",
        "Board workspace changed; refresh Git status and retry.",
      );
    }

    if (input.branch !== undefined && input.branch !== null) {
      sanitizeBranchName(input.branch);
    }
    const sanitizedRemoveShas = (input.removeCommitShas ?? []).map((sha) =>
      sanitizeCommitSha(sha).toLowerCase(),
    );

    const hasCommitInputs =
      input.commitShas !== undefined && input.commitShas.length > 0;
    const needsWorktreeStatus = Boolean(input.linkModifiedFiles);
    const needsHeadContext =
      Boolean(input.linkCurrentBranch) || hasCommitInputs;
    const needsRepoInspection = needsWorktreeStatus || needsHeadContext;

    let repoStatus: GitWorkspaceStatus | null = null;
    let headContext: {
      branch: string | null;
      isDetached: boolean;
      headSha: string | null;
    } | null = null;
    const resolvedCommits: GitCommitLink[] = [];

    if (needsRepoInspection) {
      const validation = await this.validateWorkspace(
        initialBoard.workspacePath,
      );
      if (!validation.ok) {
        throw new KanbanStoreError("GIT_UNAVAILABLE", validation.error);
      }

      if (needsWorktreeStatus) {
        repoStatus = await this.readRepoStatus(validation, 10);
        if (!repoStatus.available) {
          throw new KanbanStoreError(
            "GIT_UNAVAILABLE",
            repoStatus.error ?? "Git repository is unavailable.",
          );
        }
        headContext = {
          branch: isDetachedHeadBranch(repoStatus.branch)
            ? null
            : repoStatus.branch,
          isDetached: isDetachedHeadBranch(repoStatus.branch),
          headSha: repoStatus.headSha,
        };
      } else {
        headContext = await this.readHeadContext(validation.workspacePath);
      }

      if (input.expectedBranch !== undefined) {
        const currentBranchLabel = headContext.isDetached
          ? DETACHED_HEAD_LABEL
          : headContext.branch;
        if (currentBranchLabel !== input.expectedBranch) {
          throw new KanbanStoreError(
            "INVALID_STATE",
            `Active Git branch changed from "${input.expectedBranch ?? "(none)"}" to "${currentBranchLabel ?? "(none)"}"; refresh Git status and retry.`,
          );
        }
      }

      const branchForCommits =
        input.branch !== undefined && input.branch !== null
          ? sanitizeBranchName(input.branch)
          : headContext.branch;

      for (const sha of input.commitShas ?? []) {
        const commit = await this.resolveCommitFromRepo(
          validation.workspacePath,
          sha,
          branchForCommits,
        );
        resolvedCommits.push(commit);
      }
    }

    const executeUpdate = async (
      mutator: (
        data: Parameters<StoreRepository["update"]>[0] extends (
          d: infer D,
        ) => unknown
          ? D
          : never,
      ) => {
        changed: boolean;
        value: LinkGitToCardResult;
      },
    ): Promise<LinkGitToCardResult> => {
      if (this.repo.updateIfChanged) {
        return this.repo.updateIfChanged(mutator);
      }
      return this.repo.update((data) => mutator(data).value);
    };

    return executeUpdate((data) => {
      const board = this.repo.resolveBoard(data, input.boardId);
      if (
        board.id !== initialBoard.id ||
        (needsRepoInspection &&
          board.workspacePath !== initialBoard.workspacePath)
      ) {
        throw new KanbanStoreError(
          "INVALID_STATE",
          "Board workspace changed while inspecting Git repository; please retry.",
        );
      }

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
      let branchWasExplicitlyUpdated = false;

      if (input.branch !== undefined) {
        linkedBranch =
          input.branch === null ? null : sanitizeBranchName(input.branch);
        card.gitBranch = linkedBranch;
        branchWasExplicitlyUpdated = true;
      } else if (input.linkCurrentBranch && headContext) {
        if (headContext.isDetached || !headContext.branch) {
          warnings.push(
            "Skipped branch linking: repository is in detached HEAD state.",
          );
        } else {
          linkedBranch = headContext.branch;
          card.gitBranch = linkedBranch;
          branchWasExplicitlyUpdated = true;
        }
      }
      const branchChanged = card.gitBranch !== previousBranch;

      // Resolve commit removals unambiguously before applying additions.
      const removedShasSet = new Set<string>();
      const removedCommits: GitCommitLink[] = [];
      for (const target of sanitizedRemoveShas) {
        const exactMatch = card.gitCommits.find(
          (c) => c.sha.toLowerCase() === target,
        );
        if (exactMatch) {
          removedShasSet.add(exactMatch.sha);
          continue;
        }
        const prefixMatches = card.gitCommits.filter((c) =>
          c.sha.toLowerCase().startsWith(target),
        );
        if (prefixMatches.length > 1) {
          throw new KanbanStoreError(
            "INVALID_INPUT",
            `Commit prefix "${target}" is ambiguous; matches ${prefixMatches.length} linked commits.`,
          );
        }
        if (prefixMatches[0]) {
          removedShasSet.add(prefixMatches[0].sha);
        }
      }
      if (removedShasSet.size > 0) {
        const kept: GitCommitLink[] = [];
        for (const commit of card.gitCommits) {
          if (removedShasSet.has(commit.sha)) {
            removedCommits.push(commit);
          } else {
            kept.push(commit);
          }
        }
        card.gitCommits = kept;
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
          candidateFiles.push(f);
        }
      }

      const validFiles: string[] = [];
      let skippedInvalidFiles = 0;
      for (const rawFile of candidateFiles) {
        if (
          !rawFile ||
          rawFile.includes("\0") ||
          rawFile.length > MAX_LINKED_FILE_PATH_LENGTH ||
          rawFile !== rawFile.trim() ||
          rawFile.trim().length === 0
        ) {
          skippedInvalidFiles += 1;
          continue;
        }
        validFiles.push(rawFile);
      }
      if (skippedInvalidFiles > 0) {
        warnings.push(
          `Skipped ${skippedInvalidFiles} file path(s) exceeding ${MAX_LINKED_FILE_PATH_LENGTH} characters or containing invalid whitespace.`,
        );
      }

      const existingFiles = new Set(card.linkedFiles);
      const addedFiles: string[] = [];
      let skippedFilesDueToCap = 0;
      for (const filePath of validFiles) {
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

        if (input.branch === null) {
          if (run.gitBranch !== null) {
            run.gitBranch = null;
            runChanged = true;
          }
        } else if (
          branchWasExplicitlyUpdated &&
          linkedBranch &&
          !isDetachedHeadBranch(linkedBranch) &&
          run.gitBranch !== linkedBranch
        ) {
          run.gitBranch = linkedBranch;
          runChanged = true;
        }

        if (run.gitCommitSha && removedShasSet.has(run.gitCommitSha)) {
          run.gitCommitSha = null;
          runChanged = true;
        }

        const explicitCommitSha =
          addedCommits[0]?.sha ?? resolvedCommits[0]?.sha ?? null;
        if (
          hasCommitInputs &&
          explicitCommitSha &&
          run.gitCommitSha !== explicitCommitSha
        ) {
          run.gitCommitSha = explicitCommitSha;
          runChanged = true;
        }

        const existingRunFiles = new Set(run.touchedFiles);
        for (const filePath of validFiles) {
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
        changed,
        value: {
          card,
          linkedBranch,
          addedCommits,
          removedCommits,
          addedFiles,
          changed,
          warnings,
        },
      };
    });
  }
}
