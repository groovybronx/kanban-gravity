import type { Board, KanbanStoreData } from "../../shared/types.js";

/**
 * Storage-agnostic persistence contract for Kanban Gravity.
 * V1 is backed by atomic JSON (`KanbanStore`); P2 will add `SqliteRepository`.
 */
export interface StoreRepository {
  /** Read the validated v2 store (seeding or migrating v1 → v2 if needed). */
  read(): Promise<KanbanStoreData>;

  /**
   * Execute an atomic read-modify-write transaction.
   * If `mutator` throws, no changes are persisted.
   */
  update<T>(mutator: (data: KanbanStoreData) => T | Promise<T>): Promise<T>;

  /** Resolve a board by ID or fall back to `data.activeBoardId`. */
  resolveBoard(data: KanbanStoreData, boardId?: string): Board;
}
