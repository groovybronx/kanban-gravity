import {
  MAX_CARD_LINKED_FILES,
  MAX_LINKED_FILE_PATH_LENGTH,
  type Board,
  type ProjectCard,
} from "../../shared/types.js";
import { KanbanStoreError } from "../storageUtils.js";

export interface SanitizeLinkedFilesResult {
  files: string[];
  warnings: string[];
}

/**
 * Normalize, deduplicate, and bound card/run file paths using shared limits.
 * In `strict` mode (used by Git linking), invalid or over-limit entries are
 * skipped with actionable warnings rather than silently coerced.
 */
export function sanitizeLinkedFiles(
  rawFiles: readonly string[],
  options: { strict?: boolean; existingFiles?: readonly string[] } = {},
): SanitizeLinkedFilesResult {
  const { strict = false, existingFiles = [] } = options;
  const warnings: string[] = [];
  const result = [...existingFiles];
  const seen = new Set(existingFiles);

  for (const rawFile of rawFiles) {
    if (strict) {
      if (rawFile.length > MAX_LINKED_FILE_PATH_LENGTH) {
        warnings.push(
          `Skipped file path exceeding ${MAX_LINKED_FILE_PATH_LENGTH} characters.`,
        );
        continue;
      }
      if (!rawFile || rawFile.includes("\0") || rawFile !== rawFile.trim()) {
        warnings.push(`Skipped invalid linked file path "${rawFile}".`);
        continue;
      }
      if (seen.has(rawFile)) {
        continue;
      }
      if (result.length >= MAX_CARD_LINKED_FILES) {
        warnings.push(
          `Card linkedFiles limit (${MAX_CARD_LINKED_FILES}) reached; skipped "${rawFile}".`,
        );
        continue;
      }
      seen.add(rawFile);
      result.push(rawFile);
    } else {
      const normalized = rawFile.trim();
      if (
        !normalized ||
        normalized.length > MAX_LINKED_FILE_PATH_LENGTH ||
        seen.has(normalized)
      ) {
        continue;
      }
      if (result.length >= MAX_CARD_LINKED_FILES) {
        break;
      }
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return { files: result, warnings };
}

/**
 * Apply a consistent blocked/unblocked transition to a card and optionally
 * re-queue any blocked AgentRun records for that task when unblocking.
 */
export function setCardBlockedState(
  board: Board,
  card: ProjectCard,
  blocked: boolean,
  reason: string | null | undefined,
  options: { requeueBlockedRuns?: boolean } = {},
): void {
  card.blocked = blocked;
  if (blocked) {
    if (reason !== undefined) {
      card.blockerReason = reason ? reason.slice(0, 1000) : null;
    }
    return;
  }

  card.blockerReason = null;
  if (options.requeueBlockedRuns) {
    for (const run of board.agentRuns) {
      if (run.taskId === card.id && run.status === "blocked") {
        run.status = "queued";
        run.blockerReason = null;
        run.completedAt = null;
      }
    }
  }
}

/**
 * Verify that `board.workspacePath` did not change between an initial read
 * outside the store lock and the subsequent `repo.update()` transaction.
 */
export function assertWorkspaceUnchanged(
  expectedWorkspacePath: string | null,
  actualWorkspacePath: string | null,
): void {
  if (actualWorkspacePath !== expectedWorkspacePath) {
    throw new KanbanStoreError(
      "CONCURRENT_WORKSPACE_CHANGE",
      "Board workspacePath changed while inspecting Git; retry the operation.",
    );
  }
}
