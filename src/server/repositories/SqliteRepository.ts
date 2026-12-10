import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_RUN_CONCURRENCY_EXCLUSIVE_STATUSES } from "../../shared/agentRunState.js";
import { inferColumnRole } from "../../shared/defaults.js";
import { createSeedStore } from "../seedDefaults.js";
import {
  BoardSchema,
  ColumnRoleSchema,
  KanbanStoreSchema,
  KnowledgeCategorySchema,
  MAX_ACTIVITY_EVENTS,
  type ActionRun,
  type ActivityEvent,
  type AgentRun,
  type Board,
  type Card,
  type Column,
  type Decision,
  type KanbanStoreData,
  type Message,
  type PendingInstruction,
} from "../../shared/types.js";
import {
  loadJsonForSqliteMigration,
  markJsonMigratedToSqlite,
} from "../migrations/jsonToSqlite.js";
import { KanbanStoreError } from "../storageUtils.js";
import type {
  ConditionalUpdateResult,
  StoreRepository,
} from "./StoreRepository.js";

const CURRENT_SCHEMA_VERSION = 5;

/**
 * A `sending` instruction whose last attempt is newer than this lease may still be
 * in flight in another live server process; startup recovery must not touch it.
 */
const SENDING_RECOVERY_LEASE_MS = 5 * 60 * 1000;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS store_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS boards (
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

CREATE TABLE IF NOT EXISTS columns (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  title TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'active',
  color TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  wip_limit INTEGER,
  action_json TEXT,
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cards (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'task',
  column_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'medium',
  tags_json TEXT NOT NULL DEFAULT '[]',
  category TEXT,
  linked_files_json TEXT NOT NULL DEFAULT '[]',
  checklist_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  idea_status TEXT NOT NULL DEFAULT 'inbox',
  exploration_notes TEXT NOT NULL DEFAULT '',
  note_status TEXT NOT NULL DEFAULT 'active',
  pinned INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  task_status TEXT NOT NULL DEFAULT 'todo',
  blocked INTEGER NOT NULL DEFAULT 0,
  blocker_reason TEXT,
  due_date TEXT,
  assignee TEXT,
  acceptance_criteria TEXT NOT NULL DEFAULT '',
  git_branch TEXT,
  git_commits_json TEXT NOT NULL DEFAULT '[]',
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cards_board_col ON cards(board_id, column_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_cards_board_type ON cards(board_id, type);

CREATE TABLE IF NOT EXISTS card_links (
  board_id TEXT NOT NULL,
  source_card_id TEXT NOT NULL,
  target_card_id TEXT NOT NULL,
  PRIMARY KEY (board_id, source_card_id, target_card_id),
  FOREIGN KEY (board_id, source_card_id) REFERENCES cards(board_id, id) ON DELETE CASCADE,
  FOREIGN KEY (board_id, target_card_id) REFERENCES cards(board_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  card_id TEXT,
  conversation_id TEXT NOT NULL,
  author_type TEXT NOT NULL,
  content TEXT NOT NULL,
  metadata_json TEXT,
  created_at TEXT NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_board_conv ON messages(board_id, conversation_id, seq);

CREATE TABLE IF NOT EXISTS pending_instructions (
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
  last_attempt_at TEXT,
  next_retry_at TEXT,
  error TEXT,
  seq INTEGER NOT NULL,
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_instructions_board_status ON pending_instructions(board_id, status, seq);

CREATE TABLE IF NOT EXISTS decisions (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  rationale TEXT NOT NULL DEFAULT '',
  category TEXT,
  status TEXT NOT NULL DEFAULT 'proposed',
  proposed_by TEXT NOT NULL,
  approved_by TEXT,
  superseded_by_id TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  agent_session_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  started_at TEXT NOT NULL,
  completed_at TEXT,
  summary TEXT NOT NULL DEFAULT '',
  result TEXT,
  error TEXT,
  blocker_reason TEXT,
  touched_files_json TEXT NOT NULL DEFAULT '[]',
  git_branch TEXT,
  git_commit_sha TEXT,
  conversation_id TEXT,
  seq INTEGER NOT NULL,
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_board_task ON agent_runs(board_id, task_id, seq);

CREATE TABLE IF NOT EXISTS action_history (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  column_id TEXT NOT NULL,
  column_title TEXT NOT NULL,
  action_kind TEXT NOT NULL,
  action_label TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  output TEXT NOT NULL DEFAULT '',
  exit_code INTEGER,
  conversation_id TEXT,
  executed_at TEXT NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS activity_events (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  card_id TEXT,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_entries USING fts5(
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  board_id UNINDEXED,
  title,
  body,
  tags
);
`;

export interface FtsSearchHit {
  entityType: "card" | "decision" | "message";
  entityId: string;
  boardId: string;
  title: string;
  snippet: string;
}

type SqlRow = Record<string, string | number | null | Uint8Array>;

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" ? value : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function groupByBoardId(rows: SqlRow[]): Map<string, SqlRow[]> {
  const grouped = new Map<string, SqlRow[]>();
  for (const row of rows) {
    const boardId = asString(row["board_id"]);
    const bucket = grouped.get(boardId);
    if (bucket) {
      bucket.push(row);
    } else {
      grouped.set(boardId, [row]);
    }
  }
  return grouped;
}

function isSqliteBusyError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const record = err as {
    code?: unknown;
    errcode?: unknown;
    message?: unknown;
  };
  const message =
    typeof record.message === "string" ? record.message.toLowerCase() : "";
  return (
    record.errcode === 5 ||
    record.code === "SQLITE_BUSY" ||
    message.includes("database is locked") ||
    message.includes("sqlite_busy")
  );
}

function parseJsonField<T>(raw: unknown, fallback: T, fieldName: string): T {
  if (typeof raw !== "string" || !raw.trim()) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new KanbanStoreError(
      "CORRUPT_STORE",
      `Malformed JSON in SQLite column "${fieldName}": ${message}`,
    );
  }
}

function buildSafeFtsQuery(query: string): string | null {
  const tokens = query
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/"/g, '""').trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    return null;
  }
  return tokens.map((t) => `"${t}"*`).join(" AND ");
}

const BOARD_CHILD_TABLES = [
  "fts_entries",
  "activity_events",
  "action_history",
  "agent_runs",
  "decisions",
  "pending_instructions",
  "messages",
  "card_links",
  "cards",
  "columns",
] as const;

function ensureColumn(
  db: DatabaseSync,
  table: string,
  column: string,
  sqlDef: string,
): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as SqlRow[];
  if (columns.some((col) => asString(col["name"]) === column)) {
    return false;
  }
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${sqlDef};`);
  return true;
}

/**
 * SQLite-backed implementation of `StoreRepository` using Node's built-in
 * `node:sqlite` (`DatabaseSync`) with WAL mode, transactional updates,
 * FTS5 full-text indexing, and controlled one-time migration from `boards.json`.
 */
export class SqliteRepository implements StoreRepository {
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly busyTimeoutMs: number;
  private db: DatabaseSync | null = null;
  private initialized = false;
  private initPromise: Promise<DatabaseSync> | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDir: string, options?: { busyTimeoutMs?: number }) {
    this.dataDir = path.resolve(dataDir);
    this.dbPath = path.join(this.dataDir, "kanban.db");
    this.busyTimeoutMs = options?.busyTimeoutMs ?? 5000;
  }

  public async read(): Promise<KanbanStoreData> {
    return this.enqueue(async () => {
      const db = await this.ensureReady();
      return this.readStoreFromDb(db);
    });
  }

  public async update<T>(
    mutator: (data: KanbanStoreData) => T | Promise<T>,
  ): Promise<T> {
    return this.updateIfChanged(async (data) => ({
      changed: true,
      value: await mutator(data),
    }));
  }

  public async updateIfChanged<T>(
    mutator: (
      data: KanbanStoreData,
    ) => ConditionalUpdateResult<T> | Promise<ConditionalUpdateResult<T>>,
  ): Promise<T> {
    return this.enqueue(async () => {
      const db = await this.ensureReady();
      db.exec("BEGIN IMMEDIATE");
      try {
        const data = this.readStoreFromDb(db);
        const beforeActiveBoardId = data.activeBoardId;
        const beforeBoardJson = new Map<string, string>(
          data.boards.map((board) => [board.id, JSON.stringify(board)]),
        );

        const result = await mutator(data);
        if (result.changed) {
          this.writeChangedBoardsToDb(
            db,
            data,
            beforeActiveBoardId,
            beforeBoardJson,
          );
          db.exec("COMMIT");
        } else {
          db.exec("ROLLBACK");
        }
        return result.value;
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Ignore rollback error if transaction was not active.
        }
        const message = err instanceof Error ? err.message : String(err);
        if (
          message.includes("UNIQUE constraint failed") &&
          message.includes("agent_runs")
        ) {
          console.error(
            JSON.stringify({
              event: "sqlite_unique_constraint_conflict",
              table: "agent_runs",
            }),
          );
          throw new KanbanStoreError(
            "INVALID_STATE",
            "Only one active AgentRun is allowed per task.",
          );
        }
        if (!(err instanceof KanbanStoreError)) {
          console.error(
            JSON.stringify({
              event: "sqlite_transaction_failed",
              error: message.slice(0, 300),
            }),
          );
        }
        throw err;
      }
    });
  }

  public resolveBoard(data: KanbanStoreData, boardId?: string): Board {
    const targetId = boardId ?? data.activeBoardId;
    const found = data.boards.find((board) => board.id === targetId);
    if (!found) {
      throw new KanbanStoreError(
        "BOARD_NOT_FOUND",
        `Board "${targetId}" does not exist.`,
      );
    }
    return found;
  }

  /**
   * Board-scoped SQLite FTS5 full-text search across active cards, decisions, and messages.
   *
   * Architectural note: `KnowledgeService.searchKnowledge` and the UI `GlobalSearchModal`
   * intentionally use the shared in-memory `searchBoardKnowledge` helper instead of `searchFts`
   * because board-scoped knowledge search requires substring matching (e.g. partial card IDs),
   * weighted field scoring, tag/category filtering, and decision approval-status filtering,
   * all running identically on server and client in sub-millisecond time for project boards.
   * `fts_entries` is kept strictly consistent with active board entities for direct SQLite
   * full-text queries and future cross-board or large-archive search.
   */
  public async searchFts(
    boardId: string | undefined,
    query: string,
    limit = 50,
  ): Promise<FtsSearchHit[]> {
    return this.enqueue(async () => {
      const db = await this.ensureReady();
      const ftsQuery = buildSafeFtsQuery(query);
      if (!ftsQuery) {
        return [];
      }
      const safeLimit = Number.isFinite(limit)
        ? Math.max(1, Math.min(200, Math.floor(limit)))
        : 50;
      const data = this.readStoreFromDb(db);
      const board = this.resolveBoard(data, boardId);
      const rows = db
        .prepare(
          `SELECT fts_entries.entity_type, fts_entries.entity_id, fts_entries.board_id, fts_entries.title,
                  snippet(fts_entries, 4, '[', ']', '...', 16) AS snippet
           FROM fts_entries
           WHERE fts_entries MATCH ?
             AND fts_entries.board_id = ?
             AND (
               fts_entries.entity_type != 'card'
               OR EXISTS (
                 SELECT 1 FROM cards c
                 WHERE c.board_id = fts_entries.board_id
                   AND c.id = fts_entries.entity_id
                   AND c.archived_at IS NULL
               )
             )
           ORDER BY bm25(fts_entries)
           LIMIT ?`,
        )
        .all(ftsQuery, board.id, safeLimit) as SqlRow[];

      return rows.map((row) => ({
        entityType: asString(row["entity_type"]) as
          "card" | "decision" | "message",
        entityId: asString(row["entity_id"]),
        boardId: asString(row["board_id"]),
        title: asString(row["title"]),
        snippet: asString(row["snippet"]),
      }));
    });
  }

  /**
   * Rebuild the entire `fts_entries` FTS5 index from current SQLite tables.
   * Excludes archived cards (`archived_at IS NOT NULL`) so stale archived hits cannot appear.
   */
  public async rebuildFtsIndex(): Promise<void> {
    return this.enqueue(async () => {
      const db = await this.ensureReady();
      db.exec("BEGIN IMMEDIATE");
      try {
        this.rebuildFtsIndexFromDb(db);
        db.exec("COMMIT");
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Ignore rollback error if transaction was not active.
        }
        throw err;
      }
    });
  }

  public close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close errors.
      }
      this.db = null;
      this.initialized = false;
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async ensureReady(): Promise<DatabaseSync> {
    if (this.db && this.initialized) {
      return this.db;
    }
    if (!this.initPromise) {
      this.initPromise = this.initializeDatabase().finally(() => {
        this.initPromise = null;
      });
    }
    return this.initPromise;
  }

  private async initializeDatabase(): Promise<DatabaseSync> {
    if (this.db && this.initialized) {
      return this.db;
    }

    await fs.mkdir(this.dataDir, { recursive: true });
    let dbExisted = false;
    try {
      await fs.access(this.dbPath);
      dbExisted = true;
    } catch {
      dbExisted = false;
    }

    // Validate and load any unmigrated boards.json before creating a new DB
    // file so corrupt JSON fails fast without leaving an empty kanban.db.
    const preloadedJsonSeed = !dbExisted
      ? await loadJsonForSqliteMigration(this.dataDir)
      : undefined;

    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(this.dbPath);
      db.exec(
        `PRAGMA busy_timeout = ${Math.max(0, Math.floor(this.busyTimeoutMs))};`,
      );
      db.exec("PRAGMA journal_mode = WAL;");
      db.exec("PRAGMA foreign_keys = ON;");

      if (dbExisted) {
        const integrity = db.prepare("PRAGMA quick_check").get() as
          SqlRow | undefined;
        if (integrity && asString(integrity["quick_check"]) !== "ok") {
          throw new KanbanStoreError(
            "CORRUPT_STORE",
            `SQLite database "${this.dbPath}" failed integrity_check.`,
          );
        }
      }

      db.exec(SCHEMA_SQL);

      if (dbExisted) {
        db.exec("BEGIN IMMEDIATE;");
        try {
          const versionRow = db
            .prepare(
              "SELECT value FROM store_meta WHERE key = 'schema_version'",
            )
            .get() as SqlRow | undefined;
          const currentVersion = versionRow
            ? Number.parseInt(asString(versionRow["value"], "0"), 10) || 0
            : 0;
          this.runSchemaMigrations(db, currentVersion);
          if (currentVersion < CURRENT_SCHEMA_VERSION) {
            db.prepare(
              "INSERT OR REPLACE INTO store_meta (key, value) VALUES ('schema_version', ?)",
            ).run(String(CURRENT_SCHEMA_VERSION));
          }
          db.exec("COMMIT;");
        } catch (migErr) {
          try {
            db.exec("ROLLBACK;");
          } catch {
            // Ignore rollback error if transaction was not active.
          }
          throw migErr;
        }
      }

      const metaRow = db
        .prepare("SELECT value FROM store_meta WHERE key = 'active_board_id'")
        .get() as SqlRow | undefined;

      if (!metaRow) {
        const jsonSeed =
          preloadedJsonSeed !== undefined
            ? preloadedJsonSeed
            : await loadJsonForSqliteMigration(this.dataDir);
        let migratedFromJson = false;
        db.exec("BEGIN IMMEDIATE");
        try {
          const currentMetaRow = db
            .prepare(
              "SELECT value FROM store_meta WHERE key = 'active_board_id'",
            )
            .get() as SqlRow | undefined;
          if (!currentMetaRow) {
            const initialData = jsonSeed ?? createSeedStore();
            this.writeStoreToDb(db, initialData);
            migratedFromJson = jsonSeed !== null;
            if (migratedFromJson) {
              this.migrateSingleActiveAgentRunPerTask(db);
            }
          }
          this.ensureActiveAgentRunUniqueIndex(db);
          db.exec("COMMIT");
        } catch (err) {
          try {
            db.exec("ROLLBACK");
          } catch {
            // Ignore rollback error.
          }
          throw err;
        }
        if (migratedFromJson) {
          await markJsonMigratedToSqlite(this.dataDir);
        }
      } else {
        this.ensureActiveAgentRunUniqueIndex(db);
      }

      this.recoverInterruptedOperations(db);

      this.db = db;
      this.initialized = true;
      return db;
    } catch (err) {
      try {
        db?.close();
      } catch {
        // Ignore close error.
      }
      if (err instanceof KanbanStoreError) {
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      if (isSqliteBusyError(err)) {
        throw new KanbanStoreError(
          "LOCK_TIMEOUT",
          `SQLite database "${this.dbPath}" is locked: ${message}`,
        );
      }
      throw new KanbanStoreError(
        "IO_ERROR",
        `Failed to initialize SQLite database "${this.dbPath}": ${message}`,
      );
    }
  }

  /**
   * Idempotent startup recovery (Plan 13 Addendum C):
   * - Transitions instructions left in `sending` to `delivery_unknown` (never auto-resends).
   * - Flags active `queued`/`running` AgentRuns whose task card is missing or archived as `blocked`.
   */
  private recoverInterruptedOperations(db: DatabaseSync): void {
    // Only recover sends whose lease has expired (or that never recorded an attempt).
    // A fresh `sending` row may belong to a live server still awaiting the host reply.
    const leaseCutoff = new Date(
      Date.now() - SENDING_RECOVERY_LEASE_MS,
    ).toISOString();
    const stuckSending = db
      .prepare(
        `SELECT board_id, id, task_id, retry_count FROM pending_instructions
         WHERE status = 'sending'
           AND (last_attempt_at IS NULL OR last_attempt_at < ?)`,
      )
      .all(leaseCutoff) as SqlRow[];
    const orphanedRuns = db
      .prepare(
        `SELECT ar.board_id, ar.id, ar.task_id
         FROM agent_runs ar
         LEFT JOIN cards c ON c.board_id = ar.board_id AND c.id = ar.task_id
         WHERE ar.status IN ('queued', 'running')
           AND (c.id IS NULL OR c.type != 'task' OR c.archived_at IS NOT NULL)`,
      )
      .all() as SqlRow[];

    if (stuckSending.length === 0 && orphanedRuns.length === 0) {
      return;
    }

    const now = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE;");
    try {
      const markUnknown = db.prepare(
        `UPDATE pending_instructions
         SET status = 'delivery_unknown',
             next_retry_at = NULL,
             error = COALESCE(error, 'Server restarted while instruction was in sending state.')
         WHERE board_id = ? AND id = ? AND status = 'sending'`,
      );
      const recoveryEvents: Array<{
        boardId: string;
        cardId: string | null;
        eventType: string;
        payload: string;
      }> = [];

      for (const row of stuckSending) {
        const boardId = asString(row["board_id"]);
        const insId = asString(row["id"]);
        const taskId = asNullableString(row["task_id"]);
        const res = markUnknown.run(boardId, insId);
        if (Number(res.changes ?? 0) > 0) {
          recoveryEvents.push({
            boardId,
            cardId: taskId,
            eventType: "InstructionDeliveryUnknown",
            payload: JSON.stringify({
              instructionId: insId,
              recoveredFrom: "sending",
              reason: "startup_recovery",
            }),
          });
        }
      }

      const blockOrphanRun = db.prepare(
        `UPDATE agent_runs
         SET status = 'blocked',
             blocker_reason = COALESCE(blocker_reason, 'Task missing or archived during startup recovery.')
         WHERE board_id = ? AND id = ? AND status IN ('queued', 'running')`,
      );
      for (const row of orphanedRuns) {
        const boardId = asString(row["board_id"]);
        const runId = asString(row["id"]);
        const taskId = asString(row["task_id"]);
        const res = blockOrphanRun.run(boardId, runId);
        if (Number(res.changes ?? 0) > 0) {
          recoveryEvents.push({
            boardId,
            cardId: taskId,
            eventType: "AgentRunBlocked",
            payload: JSON.stringify({
              runId,
              blockerReason:
                "Task missing or archived during startup recovery.",
              reason: "startup_recovery",
            }),
          });
        }
      }

      // Activity seq 0 is the newest event (history is read newest-first). Put recovery
      // events ahead of existing history and trim to the shared cap so later board
      // validation is not broken by a full history.
      const shiftHistory = db.prepare(
        "UPDATE activity_events SET seq = seq + ? WHERE board_id = ?",
      );
      const insertEvent = db.prepare(
        `INSERT INTO activity_events (id, board_id, card_id, event_type, actor, payload_json, created_at, seq)
         VALUES (?, ?, ?, ?, 'system', ?, ?, ?)`,
      );
      const trimHistory = db.prepare(
        "DELETE FROM activity_events WHERE board_id = ? AND seq >= ?",
      );
      const eventsByBoard = new Map<string, typeof recoveryEvents>();
      for (const evt of recoveryEvents) {
        const list = eventsByBoard.get(evt.boardId) ?? [];
        list.push(evt);
        eventsByBoard.set(evt.boardId, list);
      }
      for (const [boardId, events] of eventsByBoard) {
        shiftHistory.run(events.length, boardId);
        events.forEach((evt, index) => {
          insertEvent.run(
            `evt-rec-${globalThis.crypto.randomUUID().slice(0, 12)}`,
            boardId,
            evt.cardId,
            evt.eventType,
            evt.payload,
            now,
            index,
          );
        });
        trimHistory.run(boardId, MAX_ACTIVITY_EVENTS);
      }

      db.exec("COMMIT;");
      console.warn(
        JSON.stringify({
          event: "startup_recovery_completed",
          recoveredSendingInstructions: stuckSending.length,
          recoveredOrphanedRuns: orphanedRuns.length,
        }),
      );
    } catch (err) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback error.
      }
      throw err;
    }
  }

  private ensureActiveAgentRunUniqueIndex(db: DatabaseSync): void {
    const activeStatusesSql = AGENT_RUN_CONCURRENCY_EXCLUSIVE_STATUSES.map(
      (s) => `'${s}'`,
    ).join(", ");
    db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_runs_one_active_per_task
       ON agent_runs(board_id, task_id)
       WHERE status IN (${activeStatusesSql});`,
    );
  }

  private runSchemaMigrations(db: DatabaseSync, currentVersion: number): void {
    ensureColumn(db, "decisions", "category", "TEXT");
    ensureColumn(db, "pending_instructions", "last_attempt_at", "TEXT");
    ensureColumn(db, "pending_instructions", "next_retry_at", "TEXT");
    ensureColumn(db, "cards", "git_branch", "TEXT");
    ensureColumn(db, "cards", "git_commits_json", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn(db, "agent_runs", "git_branch", "TEXT");
    ensureColumn(db, "agent_runs", "git_commit_sha", "TEXT");

    if (ensureColumn(db, "columns", "role", "TEXT NOT NULL DEFAULT 'active'")) {
      const existingCols = db
        .prepare("SELECT board_id, id, title FROM columns")
        .all() as SqlRow[];
      const updateRole = db.prepare(
        "UPDATE columns SET role = ? WHERE board_id = ? AND id = ?",
      );
      for (const cRow of existingCols) {
        const colId = asString(cRow["id"]);
        const colTitle = asString(cRow["title"]);
        updateRole.run(
          inferColumnRole({ id: colId, title: colTitle }),
          asString(cRow["board_id"]),
          colId,
        );
      }
    }

    if (currentVersion < 4) {
      this.migrateSingleActiveAgentRunPerTask(db);
    }
    if (currentVersion < 5) {
      this.rebuildFtsIndexFromDb(db);
    }
    this.ensureActiveAgentRunUniqueIndex(db);
  }

  private rebuildFtsIndexFromDb(db: DatabaseSync): void {
    db.exec("DELETE FROM fts_entries;");
    const insertFts = db.prepare(
      `INSERT INTO fts_entries (entity_type, entity_id, board_id, title, body, tags)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    const cardStmt = db.prepare(
      `SELECT id, board_id, title, description, notes, exploration_notes, tags_json
       FROM cards
       WHERE archived_at IS NULL`,
    );
    for (const rawRow of cardStmt.iterate()) {
      const row = rawRow as SqlRow;
      const tags = parseJsonField<string[]>(
        row["tags_json"],
        [],
        "cards.tags_json",
      );
      insertFts.run(
        "card",
        asString(row["id"]),
        asString(row["board_id"]),
        asString(row["title"]),
        `${asString(row["description"])}\n${asString(row["notes"])}\n${asString(row["exploration_notes"])}`,
        tags.join(" "),
      );
    }

    db.exec(
      `INSERT INTO fts_entries (entity_type, entity_id, board_id, title, body, tags)
       SELECT 'message', id, board_id, conversation_id, content, ''
       FROM messages`,
    );

    const decStmt = db.prepare(
      `SELECT id, board_id, title, description, rationale, tags_json
       FROM decisions`,
    );
    for (const rawRow of decStmt.iterate()) {
      const row = rawRow as SqlRow;
      const tags = parseJsonField<string[]>(
        row["tags_json"],
        [],
        "decisions.tags_json",
      );
      insertFts.run(
        "decision",
        asString(row["id"]),
        asString(row["board_id"]),
        asString(row["title"]),
        `${asString(row["description"])}\n${asString(row["rationale"])}`,
        tags.join(" "),
      );
    }
  }

  private migrateSingleActiveAgentRunPerTask(db: DatabaseSync): void {
    const activeStatusesSql = AGENT_RUN_CONCURRENCY_EXCLUSIVE_STATUSES.map(
      (s) => `'${s}'`,
    ).join(", ");
    const duplicateGroups = db
      .prepare(
        `SELECT board_id, task_id, COUNT(*) AS cnt
         FROM agent_runs
         WHERE status IN (${activeStatusesSql})
         GROUP BY board_id, task_id
         HAVING COUNT(*) > 1`,
      )
      .all() as SqlRow[];

    if (duplicateGroups.length > 0) {
      const now = new Date().toISOString();
      const diagnostics: Array<{
        boardId: string;
        taskId: string;
        keptRunId: string;
        supersededRunIds: string[];
      }> = [];

      const selectGroupRuns = db.prepare(
        `SELECT id, status, seq
         FROM agent_runs
         WHERE board_id = ? AND task_id = ? AND status IN (${activeStatusesSql})
         ORDER BY
           CASE status
             WHEN 'awaiting_review' THEN 0
             WHEN 'running' THEN 1
             WHEN 'blocked' THEN 2
             WHEN 'queued' THEN 3
             ELSE 4
           END ASC,
           seq ASC`,
      );
      const supersedeRun = db.prepare(
        `UPDATE agent_runs
         SET status = 'failed',
             completed_at = COALESCE(completed_at, ?),
             error = COALESCE(error, 'Superseded during schema v4 single-active-run migration')
         WHERE board_id = ? AND id = ?`,
      );

      for (const grp of duplicateGroups) {
        const boardId = asString(grp["board_id"]);
        const taskId = asString(grp["task_id"]);
        const runs = selectGroupRuns.all(boardId, taskId) as SqlRow[];
        const awaitingCount = runs.filter(
          (r) => asString(r["status"]) === "awaiting_review",
        ).length;
        const blockedCount = runs.filter(
          (r) => asString(r["status"]) === "blocked",
        ).length;
        const runningCount = runs.filter(
          (r) => asString(r["status"]) === "running",
        ).length;

        // Multiple live sessions cannot be ranked safely: we cannot know which one
        // is authoritative or whether the others actually stopped. Abort instead.
        if (awaitingCount > 1 || blockedCount > 1 || runningCount > 1) {
          console.error(
            JSON.stringify({
              event: "sqlite_migration_aborted_ambiguous_runs",
              boardId,
              taskId,
              awaitingCount,
              blockedCount,
              runningCount,
              runIds: runs.map((r) => asString(r["id"])),
            }),
          );
          throw new KanbanStoreError(
            "INVALID_STATE",
            `Cannot safely auto-resolve ${runs.length} conflicting active AgentRuns on task "${taskId}" (board "${boardId}"): ${awaitingCount} awaiting_review, ${blockedCount} blocked, ${runningCount} running (run IDs: ${runs.map((r) => asString(r["id"])).join(", ")}). Resolve them before migrating.`,
          );
        }

        const [kept, ...superseded] = runs;
        if (!kept) continue;
        const keptRunId = asString(kept["id"]);
        const supersededRunIds: string[] = [];
        for (const s of superseded) {
          const sId = asString(s["id"]);
          supersedeRun.run(now, boardId, sId);
          supersededRunIds.push(sId);
        }
        diagnostics.push({
          boardId,
          taskId,
          keptRunId,
          supersededRunIds,
        });
      }

      console.warn(
        JSON.stringify({
          event: "sqlite_migration_duplicate_active_runs_resolved",
          resolvedGroups: diagnostics,
        }),
      );
    }

    this.ensureActiveAgentRunUniqueIndex(db);

    const fkErrors = db.prepare("PRAGMA foreign_key_check").all() as SqlRow[];
    if (fkErrors.length > 0) {
      throw new KanbanStoreError(
        "CORRUPT_STORE",
        `Foreign key check failed after schema v4 migration (${fkErrors.length} violations).`,
      );
    }
    const integrity = db.prepare("PRAGMA integrity_check").get() as
      SqlRow | undefined;
    if (integrity && asString(integrity["integrity_check"]) !== "ok") {
      throw new KanbanStoreError(
        "CORRUPT_STORE",
        `SQLite integrity check failed after schema v4 migration: ${asString(integrity["integrity_check"])}`,
      );
    }
  }

  private readStoreFromDb(db: DatabaseSync): KanbanStoreData {
    const activeMeta = db
      .prepare("SELECT value FROM store_meta WHERE key = 'active_board_id'")
      .get() as SqlRow | undefined;
    const activeBoardId = asString(activeMeta?.["value"]);

    const boardRows = db
      .prepare("SELECT * FROM boards ORDER BY created_at ASC")
      .all() as SqlRow[];

    const colsByBoard = groupByBoardId(
      db
        .prepare("SELECT * FROM columns ORDER BY sort_order ASC")
        .all() as SqlRow[],
    );
    const linksByBoard = groupByBoardId(
      db
        .prepare(
          "SELECT board_id, source_card_id, target_card_id FROM card_links",
        )
        .all() as SqlRow[],
    );
    const cardsByBoard = groupByBoardId(
      db
        .prepare("SELECT * FROM cards ORDER BY sort_order ASC")
        .all() as SqlRow[],
    );
    const msgsByBoard = groupByBoardId(
      db.prepare("SELECT * FROM messages ORDER BY seq ASC").all() as SqlRow[],
    );
    const insByBoard = groupByBoardId(
      db
        .prepare("SELECT * FROM pending_instructions ORDER BY seq ASC")
        .all() as SqlRow[],
    );
    const decsByBoard = groupByBoardId(
      db.prepare("SELECT * FROM decisions ORDER BY seq ASC").all() as SqlRow[],
    );
    const runsByBoard = groupByBoardId(
      db.prepare("SELECT * FROM agent_runs ORDER BY seq ASC").all() as SqlRow[],
    );
    const actsByBoard = groupByBoardId(
      db
        .prepare("SELECT * FROM action_history ORDER BY seq ASC")
        .all() as SqlRow[],
    );
    const evtsByBoard = groupByBoardId(
      db
        .prepare("SELECT * FROM activity_events ORDER BY seq ASC")
        .all() as SqlRow[],
    );

    const boards: Board[] = boardRows.map((bRow) => {
      const boardId = asString(bRow["id"]);

      const colRows = colsByBoard.get(boardId) ?? [];
      const columns: Column[] = colRows.map((row) => {
        const id = asString(row["id"]);
        const title = asString(row["title"]);
        const parsedRole = ColumnRoleSchema.safeParse(row["role"]);
        return {
          id,
          title,
          role: parsedRole.success
            ? parsedRole.data
            : inferColumnRole({ id, title }),
          color: asString(row["color"]) as Column["color"],
          order: asNumber(row["sort_order"]),
          wipLimit: asNullableNumber(row["wip_limit"]),
          action: parseJsonField<Column["action"]>(
            row["action_json"],
            null,
            "columns.action_json",
          ),
        };
      });

      const linkRows = linksByBoard.get(boardId) ?? [];
      const linksBySource = new Map<string, string[]>();
      for (const lRow of linkRows) {
        const src = asString(lRow["source_card_id"]);
        const tgt = asString(lRow["target_card_id"]);
        const list = linksBySource.get(src) ?? [];
        list.push(tgt);
        linksBySource.set(src, list);
      }

      const cardRows = cardsByBoard.get(boardId) ?? [];
      const cards: Card[] = cardRows.map((row) => {
        const cardId = asString(row["id"]);
        return {
          id: cardId,
          type: asString(row["type"], "task") as Card["type"],
          columnId: asString(row["column_id"]),
          order: asNumber(row["sort_order"]),
          title: asString(row["title"]),
          description: asString(row["description"]),
          priority: asString(row["priority"], "medium") as Card["priority"],
          tags: parseJsonField<string[]>(
            row["tags_json"],
            [],
            "cards.tags_json",
          ),
          category: asNullableString(row["category"]),
          linkedFiles: parseJsonField<string[]>(
            row["linked_files_json"],
            [],
            "cards.linked_files_json",
          ),
          linkedCardIds: linksBySource.get(cardId) ?? [],
          checklist: parseJsonField<Card["checklist"]>(
            row["checklist_json"],
            [],
            "cards.checklist_json",
          ),
          notes: asString(row["notes"]),
          ideaStatus: asString(
            row["idea_status"],
            "inbox",
          ) as Card["ideaStatus"],
          explorationNotes: asString(row["exploration_notes"]),
          noteStatus: asString(
            row["note_status"],
            "active",
          ) as Card["noteStatus"],
          pinned: asNumber(row["pinned"]) === 1,
          favorite: asNumber(row["favorite"]) === 1,
          taskStatus: asString(
            row["task_status"],
            "todo",
          ) as Card["taskStatus"],
          blocked: asNumber(row["blocked"]) === 1,
          blockerReason: asNullableString(row["blocker_reason"]),
          dueDate: asNullableString(row["due_date"]),
          assignee: asNullableString(row["assignee"]),
          acceptanceCriteria: asString(row["acceptance_criteria"]),
          gitBranch: asNullableString(row["git_branch"]),
          gitCommits: parseJsonField<Card["gitCommits"]>(
            row["git_commits_json"],
            [],
            "cards.git_commits_json",
          ),
          archivedAt: asNullableString(row["archived_at"]),
          createdAt: asString(row["created_at"]),
          updatedAt: asString(row["updated_at"]),
        };
      });

      const msgRows = msgsByBoard.get(boardId) ?? [];
      const messages: Message[] = msgRows.map((row) => ({
        id: asString(row["id"]),
        projectId: boardId,
        cardId: asNullableString(row["card_id"]),
        conversationId: asString(row["conversation_id"]),
        authorType: asString(row["author_type"]) as Message["authorType"],
        content: asString(row["content"]),
        ...(row["metadata_json"]
          ? {
              metadata: parseJsonField<Message["metadata"]>(
                row["metadata_json"],
                undefined,
                "messages.metadata_json",
              ),
            }
          : {}),
        createdAt: asString(row["created_at"]),
      }));

      const insRows = insByBoard.get(boardId) ?? [];
      const pendingInstructions: PendingInstruction[] = insRows.map((row) => ({
        id: asString(row["id"]),
        projectId: boardId,
        taskId: asNullableString(row["task_id"]),
        conversationId: asNullableString(row["conversation_id"]),
        content: asString(row["content"]),
        status: asString(row["status"]) as PendingInstruction["status"],
        createdAt: asString(row["created_at"]),
        deliveredAt: asNullableString(row["delivered_at"]),
        acknowledgedAt: asNullableString(row["acknowledged_at"]),
        retryCount: asNumber(row["retry_count"]),
        lastAttemptAt: asNullableString(row["last_attempt_at"]),
        nextRetryAt: asNullableString(row["next_retry_at"]),
        error: asNullableString(row["error"]),
      }));

      const decRows = decsByBoard.get(boardId) ?? [];
      const decisions: Decision[] = decRows.map((row) => {
        const parsedCategory = KnowledgeCategorySchema.safeParse(
          asNullableString(row["category"]),
        );
        return {
          id: asString(row["id"]),
          projectId: boardId,
          title: asString(row["title"]),
          description: asString(row["description"]),
          rationale: asString(row["rationale"]),
          category: parsedCategory.success ? parsedCategory.data : null,
          status: asString(row["status"]) as Decision["status"],
          proposedBy: asString(row["proposed_by"]),
          approvedBy: asNullableString(row["approved_by"]),
          supersededById: asNullableString(row["superseded_by_id"]),
          tags: parseJsonField<string[]>(
            row["tags_json"],
            [],
            "decisions.tags_json",
          ),
          createdAt: asString(row["created_at"]),
          updatedAt: asString(row["updated_at"]),
        };
      });

      const runRows = runsByBoard.get(boardId) ?? [];
      const agentRuns: AgentRun[] = runRows.map((row) => ({
        id: asString(row["id"]),
        projectId: boardId,
        taskId: asString(row["task_id"]),
        agentSessionId: asNullableString(row["agent_session_id"]),
        status: asString(row["status"]) as AgentRun["status"],
        startedAt: asString(row["started_at"]),
        completedAt: asNullableString(row["completed_at"]),
        summary: asString(row["summary"]),
        result: asNullableString(row["result"]),
        error: asNullableString(row["error"]),
        blockerReason: asNullableString(row["blocker_reason"]),
        touchedFiles: parseJsonField<string[]>(
          row["touched_files_json"],
          [],
          "agent_runs.touched_files_json",
        ),
        gitBranch: asNullableString(row["git_branch"]),
        gitCommitSha: asNullableString(row["git_commit_sha"]),
        conversationId: asNullableString(row["conversation_id"]),
      }));

      const actRows = actsByBoard.get(boardId) ?? [];
      const actionHistory: ActionRun[] = actRows.map((row) => ({
        id: asString(row["id"]),
        cardId: asString(row["card_id"]),
        columnId: asString(row["column_id"]),
        columnTitle: asString(row["column_title"]),
        actionKind: asString(row["action_kind"]) as ActionRun["actionKind"],
        actionLabel: asString(row["action_label"]),
        status: asString(row["status"]) as ActionRun["status"],
        summary: asString(row["summary"]),
        output: asString(row["output"]),
        exitCode: asNullableNumber(row["exit_code"]),
        conversationId: asNullableString(row["conversation_id"]),
        executedAt: asString(row["executed_at"]),
      }));

      const evtRows = evtsByBoard.get(boardId) ?? [];
      const activityEvents: ActivityEvent[] = evtRows.map((row) => ({
        id: asString(row["id"]),
        projectId: boardId,
        cardId: asNullableString(row["card_id"]),
        eventType: asString(row["event_type"]) as ActivityEvent["eventType"],
        actor: asString(row["actor"]),
        payload: parseJsonField<ActivityEvent["payload"]>(
          row["payload_json"],
          {},
          "activity_events.payload_json",
        ),
        createdAt: asString(row["created_at"]),
      }));

      return {
        id: boardId,
        name: asString(bRow["name"]),
        description: asString(bRow["description"]),
        status: asString(bRow["status"], "active") as Board["status"],
        workspacePath: asNullableString(bRow["workspace_path"]),
        keyPrefix: asString(bRow["key_prefix"], "KBG"),
        nextCardNumber: asNumber(bRow["next_card_number"], 1),
        columns,
        cards,
        actionHistory,
        messages,
        pendingInstructions,
        decisions,
        agentRuns,
        activityEvents,
        createdAt: asString(bRow["created_at"]),
        updatedAt: asString(bRow["updated_at"]),
      };
    });

    return {
      version: 2,
      activeBoardId,
      boards,
    };
  }

  private writeChangedBoardsToDb(
    db: DatabaseSync,
    data: KanbanStoreData,
    beforeActiveBoardId: string,
    beforeBoardJson: Map<string, string>,
  ): void {
    if (data.activeBoardId !== beforeActiveBoardId) {
      db.prepare(
        "INSERT OR REPLACE INTO store_meta (key, value) VALUES ('active_board_id', ?)",
      ).run(data.activeBoardId);
    }

    const afterIds = new Set<string>();
    for (const board of data.boards) {
      afterIds.add(board.id);
      const prevJson = beforeBoardJson.get(board.id);
      if (prevJson === undefined || JSON.stringify(board) !== prevJson) {
        const validatedBoard = BoardSchema.parse(board);
        this.writeBoardToDb(db, validatedBoard);
      }
    }

    for (const oldBoardId of beforeBoardJson.keys()) {
      if (!afterIds.has(oldBoardId)) {
        this.deleteBoardFromDb(db, oldBoardId);
      }
    }
  }

  private deleteBoardFromDb(db: DatabaseSync, boardId: string): void {
    for (const table of BOARD_CHILD_TABLES) {
      db.prepare(`DELETE FROM ${table} WHERE board_id = ?`).run(boardId);
    }
    db.prepare("DELETE FROM boards WHERE id = ?").run(boardId);
  }

  private writeStoreToDb(db: DatabaseSync, data: KanbanStoreData): void {
    const validated = KanbanStoreSchema.parse(data);

    for (const table of BOARD_CHILD_TABLES) {
      db.exec(`DELETE FROM ${table};`);
    }
    db.exec(`
      DELETE FROM boards;
      DELETE FROM store_meta;
    `);

    const insertMeta = db.prepare(
      "INSERT INTO store_meta (key, value) VALUES (?, ?)",
    );
    insertMeta.run("schema_version", String(CURRENT_SCHEMA_VERSION));
    insertMeta.run("active_board_id", validated.activeBoardId);

    for (const board of validated.boards) {
      this.writeBoardToDb(db, board);
    }
  }

  private writeBoardToDb(db: DatabaseSync, board: Board): void {
    this.deleteBoardFromDb(db, board.id);

    const insertBoard = db.prepare(
      `INSERT INTO boards (id, name, description, status, workspace_path, key_prefix, next_card_number, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertCol = db.prepare(
      `INSERT INTO columns (id, board_id, title, role, color, sort_order, wip_limit, action_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertCard = db.prepare(
      `INSERT INTO cards (
        id, board_id, type, column_id, sort_order, title, description, priority,
        tags_json, category, linked_files_json, checklist_json, notes,
        idea_status, exploration_notes, note_status, pinned, favorite,
        task_status, blocked, blocker_reason, due_date, assignee,
        acceptance_criteria, git_branch, git_commits_json, archived_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertLink = db.prepare(
      "INSERT OR IGNORE INTO card_links (board_id, source_card_id, target_card_id) VALUES (?, ?, ?)",
    );
    const insertMsg = db.prepare(
      `INSERT INTO messages (id, board_id, card_id, conversation_id, author_type, content, metadata_json, created_at, seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertIns = db.prepare(
      `INSERT INTO pending_instructions (id, board_id, task_id, conversation_id, content, status, created_at, delivered_at, acknowledged_at, retry_count, last_attempt_at, next_retry_at, error, seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertDec = db.prepare(
      `INSERT INTO decisions (id, board_id, title, description, rationale, category, status, proposed_by, approved_by, superseded_by_id, tags_json, created_at, updated_at, seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertRun = db.prepare(
      `INSERT INTO agent_runs (id, board_id, task_id, agent_session_id, status, started_at, completed_at, summary, result, error, blocker_reason, touched_files_json, git_branch, git_commit_sha, conversation_id, seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertAction = db.prepare(
      `INSERT INTO action_history (id, board_id, card_id, column_id, column_title, action_kind, action_label, status, summary, output, exit_code, conversation_id, executed_at, seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertEvent = db.prepare(
      `INSERT INTO activity_events (id, board_id, card_id, event_type, actor, payload_json, created_at, seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertFts = db.prepare(
      `INSERT INTO fts_entries (entity_type, entity_id, board_id, title, body, tags)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    insertBoard.run(
      board.id,
      board.name,
      board.description,
      board.status,
      board.workspacePath,
      board.keyPrefix,
      board.nextCardNumber,
      board.createdAt,
      board.updatedAt,
    );

    for (const col of board.columns) {
      insertCol.run(
        col.id,
        board.id,
        col.title,
        inferColumnRole(col),
        col.color,
        col.order,
        col.wipLimit,
        col.action ? JSON.stringify(col.action) : null,
      );
    }

    const cardIdSet = new Set(board.cards.map((c) => c.id));
    for (const card of board.cards) {
      insertCard.run(
        card.id,
        board.id,
        card.type,
        card.columnId,
        card.order,
        card.title,
        card.description,
        card.priority,
        JSON.stringify(card.tags),
        card.category,
        JSON.stringify(card.linkedFiles),
        JSON.stringify(card.checklist),
        card.notes,
        card.ideaStatus,
        card.explorationNotes,
        card.noteStatus,
        card.pinned ? 1 : 0,
        card.favorite ? 1 : 0,
        card.taskStatus,
        card.blocked ? 1 : 0,
        card.blockerReason,
        card.dueDate,
        card.assignee,
        card.acceptanceCriteria,
        card.gitBranch,
        JSON.stringify(card.gitCommits),
        card.archivedAt,
        card.createdAt,
        card.updatedAt,
      );
      if (card.archivedAt === null) {
        insertFts.run(
          "card",
          card.id,
          board.id,
          card.title,
          `${card.description}\n${card.notes}\n${card.explorationNotes}`,
          card.tags.join(" "),
        );
      }
    }

    for (const card of board.cards) {
      for (const targetId of card.linkedCardIds) {
        if (cardIdSet.has(targetId)) {
          insertLink.run(board.id, card.id, targetId);
        }
      }
    }

    board.messages.forEach((msg, seq) => {
      insertMsg.run(
        msg.id,
        board.id,
        msg.cardId,
        msg.conversationId,
        msg.authorType,
        msg.content,
        msg.metadata ? JSON.stringify(msg.metadata) : null,
        msg.createdAt,
        seq,
      );
      insertFts.run(
        "message",
        msg.id,
        board.id,
        msg.conversationId,
        msg.content,
        "",
      );
    });

    board.pendingInstructions.forEach((ins, seq) => {
      insertIns.run(
        ins.id,
        board.id,
        ins.taskId,
        ins.conversationId,
        ins.content,
        ins.status,
        ins.createdAt,
        ins.deliveredAt,
        ins.acknowledgedAt,
        ins.retryCount,
        ins.lastAttemptAt,
        ins.nextRetryAt,
        ins.error,
        seq,
      );
    });

    board.decisions.forEach((dec, seq) => {
      insertDec.run(
        dec.id,
        board.id,
        dec.title,
        dec.description,
        dec.rationale,
        dec.category ?? null,
        dec.status,
        dec.proposedBy,
        dec.approvedBy,
        dec.supersededById,
        JSON.stringify(dec.tags),
        dec.createdAt,
        dec.updatedAt,
        seq,
      );
      insertFts.run(
        "decision",
        dec.id,
        board.id,
        dec.title,
        `${dec.description}\n${dec.rationale}`,
        dec.tags.join(" "),
      );
    });

    board.agentRuns.forEach((run, seq) => {
      insertRun.run(
        run.id,
        board.id,
        run.taskId,
        run.agentSessionId,
        run.status,
        run.startedAt,
        run.completedAt,
        run.summary,
        run.result,
        run.error,
        run.blockerReason,
        JSON.stringify(run.touchedFiles),
        run.gitBranch,
        run.gitCommitSha,
        run.conversationId,
        seq,
      );
    });

    board.actionHistory.forEach((act, seq) => {
      insertAction.run(
        act.id,
        board.id,
        act.cardId,
        act.columnId,
        act.columnTitle,
        act.actionKind,
        act.actionLabel,
        act.status,
        act.summary,
        act.output,
        act.exitCode,
        act.conversationId,
        act.executedAt,
        seq,
      );
    });

    board.activityEvents.forEach((evt, seq) => {
      insertEvent.run(
        evt.id,
        board.id,
        evt.cardId,
        evt.eventType,
        evt.actor,
        JSON.stringify(evt.payload),
        evt.createdAt,
        seq,
      );
    });
  }
}
