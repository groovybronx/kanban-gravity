import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { AgentService } from "../src/server/services/AgentService.js";
import { CardService } from "../src/server/services/CardService.js";
import { GitService } from "../src/server/services/GitService.js";
import { KanbanStore } from "../src/server/store.js";
import { createSeedStore } from "../src/shared/defaults.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test Author",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test Author",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      LC_ALL: "C",
    },
    encoding: "utf8",
  });
  return stdout.trim();
}

async function initTempRepo(repoDir: string): Promise<string> {
  await git(repoDir, ["init", "-b", "main"]);
  await fs.writeFile(path.join(repoDir, "README.md"), "# Test Repo\n", "utf8");
  await git(repoDir, ["add", "README.md"]);
  await git(repoDir, ["commit", "-m", "chore: initial commit"]);
  return git(repoDir, ["rev-parse", "HEAD"]);
}

describe("GitService & Git persistence (DDD-10)", () => {
  let tempDir: string;
  let dataDir: string;
  let repoDir: string;
  let store: KanbanStore;
  let activity: ActivityService;
  let gitService: GitService;
  let cardService: CardService;
  let agentService: AgentService;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kanban-git-test-"));
    dataDir = path.join(tempDir, "data");
    repoDir = path.join(tempDir, "repo");
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(repoDir, { recursive: true });

    store = new KanbanStore(dataDir);
    activity = new ActivityService(store);
    gitService = new GitService(store, activity);
    cardService = new CardService(store, activity);
    agentService = new AgentService(store, activity, gitService);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("reports unavailable gracefully when workspacePath is unset or not a Git repo", async () => {
    const unsetStatus = await gitService.getWorkspaceStatus();
    expect(unsetStatus.available).toBe(false);
    expect(unsetStatus.workspacePath).toBeNull();
    expect(unsetStatus.error).toContain("workspacePath");

    await store.updateBoard({
      boardId: "board-default",
      workspacePath: tempDir,
    });
    const nonGitStatus = await gitService.getWorkspaceStatus();
    expect(nonGitStatus.available).toBe(false);
    expect(nonGitStatus.workspacePath).toBe(path.resolve(tempDir));
    expect(nonGitStatus.error).toBeTruthy();

    await store.updateBoard({
      boardId: "board-default",
      workspacePath: path.join(tempDir, "does-not-exist"),
    });
    const missingStatus = await gitService.getWorkspaceStatus();
    expect(missingStatus.available).toBe(false);
    expect(missingStatus.error).toContain("not accessible");
  });

  it("reads branch, commits, and modified files safely without shell injection", async () => {
    await initTempRepo(repoDir);
    await git(repoDir, ["checkout", "-b", "feat/safe-git"]);

    const markerName = "pwned-marker";
    const markerPath = path.join(repoDir, markerName);
    const maliciousFilename = `notes $(touch ${markerName}) \`id\`.txt`;
    await fs.writeFile(
      path.join(repoDir, maliciousFilename),
      "hello\n",
      "utf8",
    );
    await git(repoDir, ["add", "--", maliciousFilename]);
    await git(repoDir, [
      "commit",
      "-m",
      `feat: handle $(touch ${markerName}); echo hi | cat`,
    ]);

    // Modify a tracked file and add an untracked file with spaces
    await fs.writeFile(path.join(repoDir, "README.md"), "# Updated\n", "utf8");
    await fs.writeFile(
      path.join(repoDir, "extra file.ts"),
      "export const x = 1;\n",
      "utf8",
    );

    await store.updateBoard({
      boardId: "board-default",
      workspacePath: repoDir,
    });

    const status = await gitService.getWorkspaceStatus();
    expect(status.available).toBe(true);
    expect(status.branch).toBe("feat/safe-git");
    expect(status.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(status.isDirty).toBe(true);
    expect(status.modifiedFiles.map((f) => f.path)).toEqual(
      expect.arrayContaining(["README.md", "extra file.ts"]),
    );
    expect(status.recentCommits).toHaveLength(2);
    expect(status.recentCommits[0]?.subject).toBe(
      `feat: handle $(touch ${markerName}); echo hi | cat`,
    );

    // Ensure no shell command was ever executed
    await expect(fs.stat(markerPath)).rejects.toThrow();
  });

  it("links branch, verified commits, and modified files to Task cards and AgentRun records", async () => {
    const firstSha = await initTempRepo(repoDir);
    await git(repoDir, ["checkout", "-b", "feat/ddd-10"]);
    await fs.writeFile(path.join(repoDir, "src.ts"), "export const a = 1;\n");
    await git(repoDir, ["add", "src.ts"]);
    await git(repoDir, ["commit", "-m", "feat: add src.ts"]);
    const secondSha = await git(repoDir, ["rev-parse", "HEAD"]);

    await fs.writeFile(path.join(repoDir, "dirty.ts"), "export const b = 2;\n");

    await store.updateBoard({
      boardId: "board-default",
      workspacePath: repoDir,
    });

    const { card: task } = await cardService.createCard({
      type: "task",
      title: "Implement Git linking",
    });
    const run = await agentService.startRun({
      taskId: task.id,
      summary: "Working on GitService",
    });
    expect(run.gitBranch).toBe("feat/ddd-10");
    expect(run.gitCommitSha).toBe(secondSha);

    const linked = await gitService.linkGitToCard({
      cardId: task.id,
      linkCurrentBranch: true,
      commitShas: [secondSha, firstSha, secondSha],
      linkModifiedFiles: true,
      runId: run.id,
      actor: "user",
    });

    expect(linked.linkedBranch).toBe("feat/ddd-10");
    expect(linked.addedCommits).toHaveLength(2);
    expect(linked.addedCommits.map((c) => c.sha)).toEqual([
      secondSha,
      firstSha,
    ]);
    expect(linked.addedFiles).toContain("dirty.ts");

    const { card } = await cardService.getCard(undefined, task.id);
    expect(card.gitBranch).toBe("feat/ddd-10");
    expect(card.gitCommits).toHaveLength(2);
    expect(card.linkedFiles).toContain("dirty.ts");

    const completed = await agentService.completeRun({
      runId: run.id,
      summary: "Finished",
    });
    expect(completed.gitBranch).toBe("feat/ddd-10");
    expect(completed.gitCommitSha).toBe(secondSha);
    expect(completed.touchedFiles).toContain("dirty.ts");

    const board = await store.getBoard();
    expect(
      board.activityEvents.some(
        (e) => e.eventType === "CardGitLinked" && e.cardId === task.id,
      ),
    ).toBe(true);
  });

  it("rejects option-injection inputs, invalid SHAs, and non-task cards", async () => {
    await initTempRepo(repoDir);
    await store.updateBoard({
      boardId: "board-default",
      workspacePath: repoDir,
    });

    const { card: task } = await cardService.createCard({
      type: "task",
      title: "Guardrail test task",
    });
    const { card: idea } = await cardService.createCard({
      type: "idea",
      title: "Not a task",
    });

    await expect(
      gitService.linkGitToCard({
        cardId: idea.id,
        branch: "main",
      }),
    ).rejects.toMatchObject({
      name: "KanbanStoreError",
      code: "INVALID_CARD_TYPE",
    });

    await expect(
      gitService.linkGitToCard({
        cardId: task.id,
        branch: "--upload-pack=evil",
      }),
    ).rejects.toMatchObject({
      name: "KanbanStoreError",
      code: "INVALID_INPUT",
    });

    await expect(
      gitService.linkGitToCard({
        cardId: task.id,
        commitShas: ["--exec=whoami"],
      }),
    ).rejects.toMatchObject({
      name: "KanbanStoreError",
      code: "INVALID_INPUT",
    });
  });

  it("persists Git fields in SQLite and migrates legacy kanban.db schemas cleanly", async () => {
    const sqliteDir = path.join(tempDir, "sqlite-db");
    await fs.mkdir(sqliteDir, { recursive: true });
    const dbPath = path.join(sqliteDir, "kanban.db");

    // Create a legacy-like database missing git_branch / git_commits_json / git_commit_sha
    const seed = createSeedStore("2026-12-09T00:00:00.000Z");
    const board = seed.boards[0]!;
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE store_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE boards (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active', workspace_path TEXT, key_prefix TEXT NOT NULL DEFAULT 'KBG',
        next_card_number INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE columns (
        id TEXT NOT NULL, board_id TEXT NOT NULL, title TEXT NOT NULL, color TEXT NOT NULL,
        sort_order INTEGER NOT NULL, wip_limit INTEGER, action_json TEXT, PRIMARY KEY (board_id, id)
      );
      CREATE TABLE cards (
        id TEXT NOT NULL, board_id TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'task',
        column_id TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'medium',
        tags_json TEXT NOT NULL DEFAULT '[]', category TEXT, linked_files_json TEXT NOT NULL DEFAULT '[]',
        checklist_json TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '',
        idea_status TEXT NOT NULL DEFAULT 'inbox', exploration_notes TEXT NOT NULL DEFAULT '',
        note_status TEXT NOT NULL DEFAULT 'active', pinned INTEGER NOT NULL DEFAULT 0,
        favorite INTEGER NOT NULL DEFAULT 0, task_status TEXT NOT NULL DEFAULT 'todo',
        blocked INTEGER NOT NULL DEFAULT 0, blocker_reason TEXT, due_date TEXT, assignee TEXT,
        acceptance_criteria TEXT NOT NULL DEFAULT '', archived_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (board_id, id)
      );
      CREATE TABLE card_links (board_id TEXT NOT NULL, source_card_id TEXT NOT NULL, target_card_id TEXT NOT NULL, PRIMARY KEY (board_id, source_card_id, target_card_id));
      CREATE TABLE messages (id TEXT NOT NULL, board_id TEXT NOT NULL, card_id TEXT, conversation_id TEXT NOT NULL, author_type TEXT NOT NULL, content TEXT NOT NULL, metadata_json TEXT, created_at TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (board_id, id));
      CREATE TABLE pending_instructions (id TEXT NOT NULL, board_id TEXT NOT NULL, task_id TEXT, conversation_id TEXT, content TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, delivered_at TEXT, acknowledged_at TEXT, retry_count INTEGER NOT NULL DEFAULT 0, error TEXT, seq INTEGER NOT NULL, PRIMARY KEY (board_id, id));
      CREATE TABLE decisions (id TEXT NOT NULL, board_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', rationale TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'proposed', proposed_by TEXT NOT NULL, approved_by TEXT, superseded_by_id TEXT, tags_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (board_id, id));
      CREATE TABLE agent_runs (id TEXT NOT NULL, board_id TEXT NOT NULL, task_id TEXT NOT NULL, agent_session_id TEXT, status TEXT NOT NULL DEFAULT 'queued', started_at TEXT NOT NULL, completed_at TEXT, summary TEXT NOT NULL DEFAULT '', result TEXT, error TEXT, blocker_reason TEXT, touched_files_json TEXT NOT NULL DEFAULT '[]', conversation_id TEXT, seq INTEGER NOT NULL, PRIMARY KEY (board_id, id));
      CREATE TABLE action_history (id TEXT NOT NULL, board_id TEXT NOT NULL, card_id TEXT NOT NULL, column_id TEXT NOT NULL, column_title TEXT NOT NULL, action_kind TEXT NOT NULL, action_label TEXT NOT NULL, status TEXT NOT NULL, summary TEXT NOT NULL, output TEXT NOT NULL DEFAULT '', exit_code INTEGER, conversation_id TEXT, executed_at TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (board_id, id));
      CREATE TABLE activity_events (id TEXT NOT NULL, board_id TEXT NOT NULL, card_id TEXT, event_type TEXT NOT NULL, actor TEXT NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (board_id, id));
    `);
    db.prepare("INSERT INTO store_meta (key, value) VALUES (?, ?)").run(
      "active_board_id",
      board.id,
    );
    db.prepare(
      "INSERT INTO boards (id, name, description, status, workspace_path, key_prefix, next_card_number, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      board.id,
      board.name,
      board.description,
      board.status,
      null,
      board.keyPrefix,
      board.nextCardNumber,
      board.createdAt,
      board.updatedAt,
    );
    for (const col of board.columns) {
      db.prepare(
        "INSERT INTO columns (id, board_id, title, color, sort_order, wip_limit, action_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(
        col.id,
        board.id,
        col.title,
        col.color,
        col.order,
        col.wipLimit,
        null,
      );
    }
    db.close();

    const repo = new SqliteRepository(sqliteDir);
    try {
      const migratedStore = new KanbanStore(sqliteDir, repo);
      const migratedActivity = new ActivityService(migratedStore);
      const migratedCardService = new CardService(
        migratedStore,
        migratedActivity,
      );
      const migratedAgentService = new AgentService(
        migratedStore,
        migratedActivity,
      );
      const migratedGitService = new GitService(
        migratedStore,
        migratedActivity,
      );

      const sha = await initTempRepo(repoDir);
      await migratedStore.updateBoard({
        boardId: board.id,
        workspacePath: repoDir,
      });

      const { card: task } = await migratedCardService.createCard({
        type: "task",
        title: "SQLite Git migration check",
      });
      const run = await migratedAgentService.startRun({
        taskId: task.id,
        gitBranch: "main",
        gitCommitSha: sha,
      });
      await migratedGitService.linkGitToCard({
        cardId: task.id,
        linkCurrentBranch: true,
        commitShas: [sha],
        runId: run.id,
      });

      repo.close();

      // Reopen fresh SqliteRepository instance and verify persisted Git metadata
      const reopened = new SqliteRepository(sqliteDir);
      try {
        const loaded = await reopened.read();
        const loadedBoard = loaded.boards[0]!;
        const loadedCard = loadedBoard.cards.find((c) => c.id === task.id);
        const loadedRun = loadedBoard.agentRuns.find((r) => r.id === run.id);
        expect(loadedCard?.gitBranch).toBe("main");
        expect(loadedCard?.gitCommits).toHaveLength(1);
        expect(loadedCard?.gitCommits[0]?.sha).toBe(sha);
        expect(loadedRun?.gitBranch).toBe("main");
        expect(loadedRun?.gitCommitSha).toBe(sha);
      } finally {
        reopened.close();
      }
    } finally {
      repo.close();
    }
  });

  it("handles detached HEAD, commit unlinking, no-op calls, and cap warnings", async () => {
    const firstSha = await initTempRepo(repoDir);
    await fs.writeFile(path.join(repoDir, "two.ts"), "export const two = 2;\n");
    await git(repoDir, ["add", "two.ts"]);
    await git(repoDir, ["commit", "-m", "feat: second commit"]);
    const secondSha = await git(repoDir, ["rev-parse", "HEAD"]);
    await git(repoDir, ["checkout", "--detach", firstSha]);

    await store.updateBoard({
      boardId: "board-default",
      workspacePath: repoDir,
    });

    const detachedStatus = await gitService.getWorkspaceStatus();
    expect(detachedStatus.available).toBe(true);
    expect(detachedStatus.branch).toBe("HEAD (detached)");

    const { card: task } = await cardService.createCard({
      type: "task",
      title: "Detached & unlinking test",
    });

    // AgentRun on detached HEAD must not pollute card.gitBranch
    const run = await agentService.startRun({ taskId: task.id });
    expect(run.gitCommitSha).toBe(firstSha);
    const afterRunCard = (await cardService.getCard(undefined, task.id)).card;
    expect(afterRunCard.gitBranch).toBeNull();

    // linkCurrentBranch on detached HEAD skips branch linking with warning
    const detachedLink = await gitService.linkGitToCard({
      cardId: task.id,
      linkCurrentBranch: true,
      commitShas: [firstSha, secondSha],
    });
    expect(detachedLink.card.gitBranch).toBeNull();
    expect(detachedLink.addedCommits).toHaveLength(2);
    expect(detachedLink.warnings.some((w) => w.includes("detached HEAD"))).toBe(
      true,
    );

    // No-op call must not emit a duplicate CardGitLinked event or change updatedAt
    const eventsBeforeNoOp = (await store.getBoard()).activityEvents.filter(
      (e) => e.eventType === "CardGitLinked" && e.cardId === task.id,
    ).length;
    const updatedBeforeNoOp = detachedLink.card.updatedAt;
    const noOp = await gitService.linkGitToCard({
      cardId: task.id,
      commitShas: [firstSha],
    });
    expect(noOp.changed).toBe(false);
    expect(noOp.card.updatedAt).toBe(updatedBeforeNoOp);
    const eventsAfterNoOp = (await store.getBoard()).activityEvents.filter(
      (e) => e.eventType === "CardGitLinked" && e.cardId === task.id,
    ).length;
    expect(eventsAfterNoOp).toBe(eventsBeforeNoOp);

    // Unlink a commit by short prefix
    const unlinked = await gitService.linkGitToCard({
      cardId: task.id,
      removeCommitShas: [secondSha.slice(0, 8)],
    });
    expect(unlinked.changed).toBe(true);
    expect(unlinked.removedCommits).toHaveLength(1);
    expect(unlinked.removedCommits[0]?.sha).toBe(secondSha);
    expect(unlinked.card.gitCommits.map((c) => c.sha)).toEqual([firstSha]);

    // Exceeding MAX_CARD_LINKED_FILES (30) surfaces a cap warning
    const manyFiles = Array.from({ length: 35 }, (_, idx) => `file-${idx}.ts`);
    const capped = await gitService.linkGitToCard({
      cardId: task.id,
      files: manyFiles,
    });
    expect(capped.addedFiles).toHaveLength(30);
    expect(capped.warnings.some((w) => w.includes("limit (30)"))).toBe(true);
  });
});
