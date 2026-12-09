import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { AgentService } from "../src/server/services/AgentService.js";
import { CardService } from "../src/server/services/CardService.js";
import { GitService } from "../src/server/services/GitService.js";
import { KanbanStoreError } from "../src/server/storageUtils.js";
import {
  AGENT_RUN_ACTIVE_STATUSES,
  AGENT_RUN_TERMINAL_STATUSES,
  validateAgentRunTransition,
} from "../src/shared/agentRunState.js";
import { isActiveAgentRun } from "../src/shared/notifications.js";

const tempDirs: string[] = [];

async function createTestServices() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kg-agentrun-sm-"));
  tempDirs.push(dir);
  const repo = new SqliteRepository(dir);
  const activity = new ActivityService();
  const git = new GitService(repo, activity);
  const cards = new CardService(repo, activity);
  const agents = new AgentService(repo, activity, git);
  return { repo, cards, agents };
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe("Batch 2 — AgentRun state machine & semantics", () => {
  it("aligns isActiveAgentRun with AGENT_RUN_ACTIVE_STATUSES and AGENT_RUN_TERMINAL_STATUSES", () => {
    for (const status of AGENT_RUN_ACTIVE_STATUSES) {
      expect(isActiveAgentRun({ status })).toBe(true);
    }
    for (const status of AGENT_RUN_TERMINAL_STATUSES) {
      expect(isActiveAgentRun({ status })).toBe(false);
    }
    expect(
      isActiveAgentRun({ status: "blocked" }, { includeBlocked: false }),
    ).toBe(false);
    expect(validateAgentRunTransition("queued", "awaiting_review").ok).toBe(
      false,
    );
  });

  it("refuses queued -> awaiting_review and leaves state intact", async () => {
    const { repo, cards, agents } = await createTestServices();
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Queued run task",
    });

    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      status: "queued",
      summary: "Initial queued",
    });

    await expect(
      agents.completeRunWithTransition({
        runId: run.id,
        status: "awaiting_review",
        summary: "Illegal completion",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    const board = repo.resolveBoard(await repo.read());
    const persisted = board.agentRuns.find((r) => r.id === run.id)!;
    expect(persisted.status).toBe("queued");
    expect(persisted.summary).toBe("Initial queued");
    expect(persisted.completedAt).toBeNull();
  });

  it("accepts running -> awaiting_review and running -> failed", async () => {
    const { cards, agents } = await createTestServices();
    const { card: task1 } = await cards.createCard({
      type: "task",
      title: "Success path",
    });
    const { run: run1 } = await agents.startRunWithTransition({
      taskId: task1.id,
      status: "running",
    });
    const completed = await agents.completeRunWithTransition({
      runId: run1.id,
      status: "awaiting_review",
      summary: "Ready for human review",
    });
    expect(completed.run.status).toBe("awaiting_review");

    const { card: task2 } = await cards.createCard({
      type: "task",
      title: "Failure path",
    });
    const { run: run2 } = await agents.startRunWithTransition({
      taskId: task2.id,
      status: "running",
    });
    const failed = await agents.completeRunWithTransition({
      runId: run2.id,
      status: "failed",
      summary: "Tests failed",
      error: "Assertion failed",
    });
    expect(failed.run.status).toBe("failed");
    expect(failed.run.error).toBe("Assertion failed");
  });

  it("enforces human-only awaiting_review -> approved and prevents re-approval", async () => {
    const { repo, cards, agents } = await createTestServices();
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Approval gate",
    });
    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      status: "running",
    });
    await agents.completeRunWithTransition({
      runId: run.id,
      summary: "Done",
    });

    await expect(
      agents.updateRun({
        runId: run.id,
        status: "approved",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN_TRANSITION" });

    const approved = await agents.approveRun(undefined, run.id);
    expect(approved.status).toBe("approved");

    await expect(agents.approveRun(undefined, run.id)).rejects.toMatchObject({
      code: "INVALID_STATE",
    });

    const board = repo.resolveBoard(await repo.read());
    expect(board.agentRuns.find((r) => r.id === run.id)?.status).toBe(
      "approved",
    );
  });

  it("rejects cross-task runId and archived task mutations", async () => {
    const { cards, agents } = await createTestServices();
    const { card: taskA } = await cards.createCard({
      type: "task",
      title: "Task A",
    });
    const { card: taskB } = await cards.createCard({
      type: "task",
      title: "Task B",
    });

    const { run } = await agents.startRunWithTransition({
      taskId: taskA.id,
      status: "running",
    });

    await expect(
      agents.startRunWithTransition({
        taskId: taskB.id,
        runId: run.id,
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    await cards.archiveCard(undefined, taskA.id);

    await expect(
      agents.startRunWithTransition({ taskId: taskA.id }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    await expect(
      agents.updateRun({ runId: run.id, summary: "Edit on archived" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    await expect(
      agents.completeRunWithTransition({
        runId: run.id,
        summary: "Complete on archived",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("leaves persisted run untouched when repository persistence fails", async () => {
    const { repo, cards, agents } = await createTestServices();
    const { card: task } = await cards.createCard({
      type: "task",
      title: "Persistence rollback",
    });
    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      status: "running",
      summary: "Before error",
    });

    const originalUpdate = repo.update.bind(repo);
    repo.update = async () => {
      throw new KanbanStoreError("SQLITE_WRITE_FAILED", "Simulated disk error");
    };

    await expect(
      agents.completeRunWithTransition({
        runId: run.id,
        summary: "Should not persist",
      }),
    ).rejects.toMatchObject({ code: "SQLITE_WRITE_FAILED" });

    repo.update = originalUpdate;
    const board = repo.resolveBoard(await repo.read());
    const persisted = board.agentRuns.find((r) => r.id === run.id)!;
    expect(persisted.status).toBe("running");
    expect(persisted.summary).toBe("Before error");
    expect(persisted.completedAt).toBeNull();
  });
});
