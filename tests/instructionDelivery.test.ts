import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import { AgentService } from "../src/server/services/AgentService.js";
import { CardService } from "../src/server/services/CardService.js";
import { ConversationService } from "../src/server/services/ConversationService.js";
import { GitService } from "../src/server/services/GitService.js";
import { isPendingInstruction } from "../src/shared/notifications.js";

const tempDirs: string[] = [];

async function createStack(dir?: string) {
  const targetDir =
    dir ?? (await fs.mkdtemp(path.join(os.tmpdir(), "kg-ins-deliv-")));
  if (!dir) {
    tempDirs.push(targetDir);
  }
  const repo = new SqliteRepository(targetDir);
  const activity = new ActivityService();
  const git = new GitService(repo, activity);
  const cards = new CardService(repo, activity);
  const conversations = new ConversationService(repo, activity);
  const agents = new AgentService(repo, activity, git);
  return { dir: targetDir, repo, cards, conversations, agents };
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe("Batch 4 — Instruction delivery lifecycle & crash recovery", () => {
  it("tracks queued -> sending -> delivered -> acknowledged and blocks duplicate sending", async () => {
    const { repo, conversations } = await createStack();
    const ins = await conversations.queueInstruction({
      content: "Implement Batch 4",
      actor: "user",
    });
    expect(ins.status).toBe("queued");

    const sending = await conversations.markSending(undefined, ins.id);
    expect(sending.status).toBe("sending");
    expect(isPendingInstruction(sending)).toBe(true);

    // Concurrent/duplicate markSending while sending must fail
    await expect(
      conversations.markSending(undefined, ins.id),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    const delivered = await conversations.markDelivered(undefined, ins.id);
    expect(delivered.status).toBe("delivered");

    // Cannot resend or fail an already delivered instruction
    await expect(
      conversations.markSending(undefined, ins.id),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    await expect(
      conversations.failInstruction(undefined, ins.id, "late fail"),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    const acked = await conversations.acknowledgeInstruction(
      undefined,
      ins.id,
      "agent",
    );
    expect(acked.status).toBe("acknowledged");
    expect(isPendingInstruction(acked)).toBe(false);

    const board = repo.resolveBoard(await repo.read());
    const events = board.activityEvents
      .filter((e) => e.payload["instructionId"] === ins.id)
      .map((e) => e.eventType);
    expect(events).toContain("InstructionQueued");
    expect(events).toContain("InstructionSending");
    expect(events).toContain("InstructionDelivered");
    expect(events).toContain("InstructionAcknowledged");
  });

  it("records delivery_unknown and requires explicit allowResendUnknown to resend", async () => {
    const { repo, conversations } = await createStack();
    const ins = await conversations.queueInstruction({
      content: "Uncertain message",
      actor: "user",
    });

    await conversations.markSending(undefined, ins.id);
    const unknown = await conversations.markDeliveryUnknown(
      undefined,
      ins.id,
      "Host sendMessage timed out",
    );
    expect(unknown.status).toBe("delivery_unknown");
    expect(unknown.retryCount).toBe(1);
    expect(unknown.nextRetryAt).toBeNull();
    expect(isPendingInstruction(unknown)).toBe(true);

    // Automatic retry without explicit confirmation must be rejected
    await expect(
      conversations.markSending(undefined, ins.id),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    // Explicit human resend confirmation is allowed and audited
    const resending = await conversations.markSending(undefined, ins.id, {
      allowResendUnknown: true,
    });
    expect(resending.status).toBe("sending");

    const board = repo.resolveBoard(await repo.read());
    const resendEvent = board.activityEvents.find(
      (e) =>
        e.eventType === "InstructionSending" &&
        e.payload["explicitResend"] === true,
    );
    expect(resendEvent).toBeDefined();
    expect(resendEvent?.actor).toBe("user");
  });

  it("recovers instructions left in sending and orphaned runs idempotently on startup", async () => {
    const { dir, repo, cards, conversations, agents } = await createStack();
    const ins = await conversations.queueInstruction({
      content: "Crash mid-send",
      actor: "user",
    });
    await conversations.markSending(undefined, ins.id);

    const { card: task } = await cards.createCard({
      type: "task",
      title: "Orphaned task",
    });
    const { run } = await agents.startRunWithTransition({
      taskId: task.id,
      status: "running",
    });
    repo.close();

    // Simulate task archival and an expired sending lease directly in SQLite
    const db = new DatabaseSync(path.join(dir, "kanban.db"));
    try {
      db.prepare("UPDATE cards SET archived_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        task.id,
      );
      const expiredAttemptAt = new Date(
        Date.now() - 6 * 60 * 1000,
      ).toISOString();
      db.prepare(
        "UPDATE pending_instructions SET last_attempt_at = ? WHERE id = ?",
      ).run(expiredAttemptAt, ins.id);
    } finally {
      db.close();
    }

    // First restart: recovers sending -> delivery_unknown and orphaned running -> blocked
    const repo2 = new SqliteRepository(dir);
    const board2 = repo2.resolveBoard(await repo2.read());
    const recoveredIns = board2.pendingInstructions.find(
      (i) => i.id === ins.id,
    )!;
    expect(recoveredIns.status).toBe("delivery_unknown");
    expect(recoveredIns.error).toContain("Server restarted");

    const recoveredRun = board2.agentRuns.find((r) => r.id === run.id)!;
    expect(recoveredRun.status).toBe("blocked");
    expect(recoveredRun.blockerReason).toContain("startup recovery");
    const eventCountAfterFirst = board2.activityEvents.length;
    repo2.close();

    // Second restart: recovery is idempotent (no duplicate recovery events)
    const repo3 = new SqliteRepository(dir);
    const board3 = repo3.resolveBoard(await repo3.read());
    expect(board3.activityEvents.length).toBe(eventCountAfterFirst);
    repo3.close();
  });
});
