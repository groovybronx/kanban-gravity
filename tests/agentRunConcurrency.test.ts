import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { AgentService } from "../src/server/services/AgentService.js";
import { CardService } from "../src/server/services/CardService.js";
import { GitService } from "../src/server/services/GitService.js";

const tempDirs: string[] = [];

async function createStack(dir?: string) {
  const targetDir =
    dir ?? (await fs.mkdtemp(path.join(os.tmpdir(), "kg-agentrun-conc-")));
  if (!dir) {
    tempDirs.push(targetDir);
  }
  const repo = new SqliteRepository(targetDir);
  const activity = new ActivityService();
  const git = new GitService(repo, activity);
  const cards = new CardService(repo, activity);
  const agents = new AgentService(repo, activity, git);
  return { dir: targetDir, repo, cards, agents };
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe("Batch 3 — AgentRun deduplication, concurrency & safe SQLite migration", () => {
  it("deduplicates sequential and concurrent startRunWithTransition calls without runId", async () => {
    const { repo, cards, agents } = await createStack();
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Concurrent start",
    });

    const [r1, r2] = await Promise.all([
      agents.startRunWithTransition({ taskId: task.id, summary: "Call 1" }),
      agents.startRunWithTransition({ taskId: task.id, summary: "Call 2" }),
    ]);

    expect(r1.run.id).toBe(r2.run.id);

    const r3 = await agents.startRunWithTransition({
      taskId: task.id,
      summary: "Call 3",
    });
    expect(r3.run.id).toBe(r1.run.id);
    expect(r3.alreadyActive).toBe(true);

    const board = repo.resolveBoard(await repo.read());
    const taskRuns = board.agentRuns.filter((r) => r.taskId === task.id);
    expect(taskRuns).toHaveLength(1);
  });

  it("enforces single active run across two separate SqliteRepository instances", async () => {
    const stack1 = await createStack();
    const stack2 = await createStack(stack1.dir);

    const { card: task } = await stack1.cards.createCard({
      type: "task",
      title: "Cross-connection task",
    });

    const [a, b] = await Promise.all([
      stack1.agents.startRunWithTransition({
        taskId: task.id,
        summary: "Repo 1",
      }),
      stack2.agents.startRunWithTransition({
        taskId: task.id,
        summary: "Repo 2",
      }),
    ]);

    expect(a.run.id).toBe(b.run.id);

    const board = stack1.repo.resolveBoard(await stack1.repo.read());
    expect(board.agentRuns.filter((r) => r.taskId === task.id)).toHaveLength(1);
  });

  it("promotes queued run, rejects cross-task runId, and allows new run after terminal status", async () => {
    const { repo, cards, agents } = await createStack();
    const { card: task1 } = await cards.createCard({
      type: "task",
      title: "Task 1",
    });
    const { card: task2 } = await cards.createCard({
      type: "task",
      title: "Task 2",
    });

    const queued = await agents.startRunWithTransition({
      taskId: task1.id,
      status: "queued",
    });
    expect(queued.run.status).toBe("queued");

    const promoted = await agents.startRunWithTransition({
      taskId: task1.id,
      status: "running",
    });
    expect(promoted.run.id).toBe(queued.run.id);
    expect(promoted.run.status).toBe("running");

    await expect(
      agents.startRunWithTransition({
        taskId: task2.id,
        runId: promoted.run.id,
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    await agents.completeRunWithTransition({
      runId: promoted.run.id,
      status: "failed",
      summary: "Failed",
      error: "boom",
    });

    const nextRun = await agents.startRunWithTransition({
      taskId: task1.id,
      status: "running",
    });
    expect(nextRun.run.id).not.toBe(promoted.run.id);
    expect(nextRun.run.status).toBe("running");

    const board = repo.resolveBoard(await repo.read());
    expect(board.agentRuns.filter((r) => r.taskId === task1.id)).toHaveLength(
      2,
    );
  });

  it("enforces partial unique index directly in SQLite", async () => {
    const { dir, cards, agents } = await createStack();
    const { card: task } = await cards.createCard({
      type: "task",
      title: "DB constraint task",
    });
    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      status: "running",
    });

    const db = new DatabaseSync(path.join(dir, "kanban.db"));
    try {
      expect(() => {
        db.prepare(
          `INSERT INTO agent_runs (id, board_id, task_id, status, started_at, summary, touched_files_json, seq)
           VALUES ('run-dup', ?, ?, 'running', ?, 'dup', '[]', 99)`,
        ).run(run.projectId, task.id, new Date().toISOString());
      }).toThrow(/UNIQUE constraint failed/);
    } finally {
      db.close();
    }
  });

  it("migrates legacy v3 DB with duplicate running/queued runs non-destructively", async () => {
    const { dir, cards, agents, repo } = await createStack();
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Legacy duplicate task",
    });
    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      status: "running",
    });
    repo.close();

    // Simulate legacy v3 DB by dropping unique index, setting schema_version=3, and inserting a duplicate queued run
    const db = new DatabaseSync(path.join(dir, "kanban.db"));
    try {
      db.exec("DROP INDEX IF EXISTS idx_agent_runs_one_active_per_task;");
      db.prepare(
        "INSERT OR REPLACE INTO store_meta (key, value) VALUES ('schema_version', '3')",
      ).run();
      db.prepare(
        `INSERT INTO agent_runs (id, board_id, task_id, status, started_at, summary, touched_files_json, seq)
         VALUES ('run-legacy-queued', ?, ?, 'queued', ?, 'legacy queued', '[]', 1)`,
      ).run(run.projectId, task.id, new Date().toISOString());
    } finally {
      db.close();
    }

    const migratedRepo = new SqliteRepository(dir);
    const board = migratedRepo.resolveBoard(await migratedRepo.read());
    const runs = board.agentRuns.filter((r) => r.taskId === task.id);
    expect(runs).toHaveLength(2);
    expect(runs.find((r) => r.id === run.id)?.status).toBe("running");
    const superseded = runs.find((r) => r.id === "run-legacy-queued")!;
    expect(superseded.status).toBe("failed");
    expect(superseded.error).toContain("schema v4");
    migratedRepo.close();
  });

  it("aborts v4 migration with diagnostic when multiple blocked runs conflict", async () => {
    const { dir, cards, agents, repo } = await createStack();
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Ambiguous blocked task",
    });
    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      status: "running",
    });
    await agents.updateRun({
      runId: run.id,
      status: "blocked",
      blockerReason: "Blocker 1",
    });
    repo.close();

    const db = new DatabaseSync(path.join(dir, "kanban.db"));
    try {
      db.exec("DROP INDEX IF EXISTS idx_agent_runs_one_active_per_task;");
      db.prepare(
        "INSERT OR REPLACE INTO store_meta (key, value) VALUES ('schema_version', '3')",
      ).run();
      db.prepare(
        `INSERT INTO agent_runs (id, board_id, task_id, status, started_at, summary, blocker_reason, touched_files_json, seq)
         VALUES ('run-legacy-blocked-2', ?, ?, 'blocked', ?, 'legacy blocked', 'Blocker 2', '[]', 1)`,
      ).run(run.projectId, task.id, new Date().toISOString());
    } finally {
      db.close();
    }

    const failingRepo = new SqliteRepository(dir);
    await expect(failingRepo.read()).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
    failingRepo.close();
  });
});
