import { useCallback, useEffect, useState } from "react";
import { matchesCardQuery } from "../../shared/knowledgeSearch.js";
import type {
  AgentRun,
  Board,
  Card,
  CardPriority,
} from "../../shared/types.js";

export interface TaskFilterState {
  query: string;
  setQuery: (value: string) => void;
  priorityFilter: CardPriority | "all";
  setPriorityFilter: (value: CardPriority | "all") => void;
  blockedOnly: boolean;
  setBlockedOnly: (value: boolean) => void;
  activeRunsOnly: boolean;
  setActiveRunsOnly: (value: boolean) => void;
  stageFilter: string;
  setStageFilter: (value: string) => void;
  hasFilters: boolean;
  resetFilters: () => void;
  filterTasks: (
    tasks: Card[],
    runsByTask: Map<string, AgentRun>,
    options?: { applyStageFilter?: boolean },
  ) => Card[];
}

export function useTaskFilters(board: Board | null): TaskFilterState {
  const [query, setQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<CardPriority | "all">(
    "all",
  );
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [activeRunsOnly, setActiveRunsOnly] = useState(false);
  const [stageFilter, setStageFilter] = useState<string>("all");

  useEffect(() => {
    if (
      board &&
      stageFilter !== "all" &&
      !board.columns.some((c) => c.id === stageFilter)
    ) {
      setStageFilter("all");
    }
  }, [board, stageFilter]);

  const normalizedQuery = query.trim().toLowerCase();
  const hasFilters =
    normalizedQuery !== "" ||
    priorityFilter !== "all" ||
    blockedOnly ||
    activeRunsOnly;

  const resetFilters = useCallback(() => {
    setQuery("");
    setPriorityFilter("all");
    setBlockedOnly(false);
    setActiveRunsOnly(false);
  }, []);

  const filterTasks = useCallback(
    (
      tasks: Card[],
      runsByTask: Map<string, AgentRun>,
      options?: { applyStageFilter?: boolean },
    ) =>
      tasks.filter((c) => {
        if (
          options?.applyStageFilter &&
          stageFilter !== "all" &&
          c.columnId !== stageFilter
        ) {
          return false;
        }
        if (!matchesCardQuery(c, normalizedQuery)) return false;
        if (priorityFilter !== "all" && c.priority !== priorityFilter) {
          return false;
        }
        if (blockedOnly && !c.blocked) return false;
        if (activeRunsOnly) {
          const status = runsByTask.get(c.id)?.status;
          if (status !== "running" && status !== "awaiting_review") {
            return false;
          }
        }
        return true;
      }),
    [stageFilter, normalizedQuery, priorityFilter, blockedOnly, activeRunsOnly],
  );

  return {
    query,
    setQuery,
    priorityFilter,
    setPriorityFilter,
    blockedOnly,
    setBlockedOnly,
    activeRunsOnly,
    setActiveRunsOnly,
    stageFilter,
    setStageFilter,
    hasFilters,
    resetFilters,
    filterTasks,
  };
}
