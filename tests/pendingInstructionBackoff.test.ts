import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteRepository } from "../src/server/repositories/SqliteRepository.js";
import { ActivityService } from "../src/server/services/ActivityService.js";
import {
  computeInstructionNextRetryAt,
  ConversationService,
} from "../src/server/services/ConversationService.js";
import { formatRetryCooldown } from "../src/ui/theme.js";

describe("PendingInstruction retry/backoff & SQLite migration", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "kanban-gravity-backoff-"),
    );
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("computes capped exponential backoff timestamps", () => {
    const baseMs = Date.parse("2026-12-09T00:00:00.000Z");
    // Retry 1 -> +30s
    expect(computeInstructionNextRetryAt(1, baseMs)).toBe(
      "2026-12-09T00:00:30.000Z",
    );
    // Retry 2 -> +60s
    expect(computeInstructionNextRetryAt(2, baseMs)).toBe(
      "2026-12-09T00:01:00.000Z",
    );
    // Retry 3 -> +120s
    expect(computeInstructionNextRetryAt(3, baseMs)).toBe(
      "2026-12-09T00:02:00.000Z",
    );
    // Retry 10 -> capped at 15m
    expect(computeInstructionNextRetryAt(10, baseMs)).toBe(
      "2026-12-09T00:15:00.000Z",
    );
  });

  it("formats future and expired retry deadlines accurately", () => {
    const nowMs = Date.parse("2026-12-09T00:00:00.000Z");
    expect(formatRetryCooldown("2026-12-09T00:00:25.000Z", nowMs)).toEqual({
      isCoolingDown: true,
      label: "Retry available in 25s",
    });
    expect(formatRetryCooldown("2026-12-09T00:02:05.000Z", nowMs)).toEqual({
      isCoolingDown: true,
      label: "Retry available in 2m 5s",
    });
    expect(formatRetryCooldown("2026-12-08T23:59:59.000Z", nowMs)).toEqual({
      isCoolingDown: false,
      label: "Retry available",
    });
    expect(formatRetryCooldown(null, nowMs)).toEqual({
      isCoolingDown: false,
      label: "Retry available",
    });
  });

  it("records lastAttemptAt, nextRetryAt, and InstructionFailed event on failInstruction, then resets on delivery/ack", async () => {
    const repo = new SqliteRepository(tempDir);
    const activity = new ActivityService(repo);
    const conversations = new ConversationService(repo, activity);

    const queued = await conversations.queueInstruction({
      content: "Run verification suite",
    });
    expect(queued.lastAttemptAt).toBeNull();
    expect(queued.nextRetryAt).toBeNull();

    const failed1 = await conversations.failInstruction(
      undefined,
      queued.id,
      "Bridge offline",
    );
    expect(failed1.status).toBe("failed");
    expect(failed1.retryCount).toBe(1);
    expect(failed1.lastAttemptAt).not.toBeNull();
    expect(failed1.nextRetryAt).not.toBeNull();
    expect(
      Date.parse(failed1.nextRetryAt!) - Date.parse(failed1.lastAttemptAt!),
    ).toBe(30_000);

    const boardAfterFail = repo.resolveBoard(await repo.read());
    const events = boardAfterFail.activityEvents.filter(
      (evt) => evt.eventType === "InstructionFailed",
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      instructionId: queued.id,
      retryCount: 1,
    });

    const delivered = await conversations.markDelivered(undefined, queued.id);
    expect(delivered.status).toBe("delivered");
    expect(delivered.nextRetryAt).toBeNull();
    expect(delivered.error).toBeNull();

    const acked = await conversations.acknowledgeInstruction(
      undefined,
      queued.id,
      "agent",
    );
    expect(acked.status).toBe("acknowledged");
    expect(acked.nextRetryAt).toBeNull();

    repo.close();
  });

  it("migrates legacy pending_instructions table without last_attempt_at and next_retry_at columns", () => {
    const dbPath = path.join(tempDir, "kanban.db");
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        workspace_path TEXT,
        key_prefix TEXT NOT NULL DEFAULT 'KBG',
        next_card_number INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE pending_instructions (
        id TEXT NOT NULL,
        board_id TEXT NOT NULL,
        task_id TEXT,
        conversation_id TEXT,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        created_at TEXT NOT NULL,
        delivered_at TEXT,
        acknowledged_at TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        seq INTEGER NOT NULL,
        PRIMARY KEY (board_id, id)
      );
    `);
    legacyDb.close();

    const repo = new SqliteRepository(tempDir);
    // Trigger initialization + migration
    return repo.read().then(() => {
      repo.close();
      const verifyDb = new DatabaseSync(dbPath);
      const cols = verifyDb
        .prepare("PRAGMA table_info(pending_instructions)")
        .all() as Array<{ name: string }>;
      const colNames = cols.map((c) => c.name);
      expect(colNames).toContain("last_attempt_at");
      expect(colNames).toContain("next_retry_at");
      verifyDb.close();
    });
  });
});
