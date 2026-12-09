import type { CardPriority } from "../../shared/types.js";
import type { TaskFilterState } from "../hooks/useTaskFilters.js";
import { PRIORITY_TOKENS } from "../theme.js";

interface TaskFilterBarProps {
  filters: TaskFilterState;
}

export function TaskFilterBar({ filters }: TaskFilterBarProps) {
  return (
    <div className="kg-filter-bar">
      <input
        className="kg-input"
        type="search"
        aria-label="Search tasks"
        placeholder="Search tasks by id, title, tag…"
        value={filters.query}
        onChange={(e) => filters.setQuery(e.target.value)}
      />
      <select
        className="kg-form-select"
        aria-label="Filter by priority"
        value={filters.priorityFilter}
        onChange={(e) =>
          filters.setPriorityFilter(e.target.value as CardPriority | "all")
        }
      >
        <option value="all">All priorities</option>
        {(Object.keys(PRIORITY_TOKENS) as CardPriority[]).map((p) => (
          <option key={p} value={p}>
            {PRIORITY_TOKENS[p].label}
          </option>
        ))}
      </select>
      <label className="kg-check">
        <input
          type="checkbox"
          checked={filters.blockedOnly}
          onChange={(e) => filters.setBlockedOnly(e.target.checked)}
        />
        <span>Blocked</span>
      </label>
      <label className="kg-check">
        <input
          type="checkbox"
          checked={filters.activeRunsOnly}
          onChange={(e) => filters.setActiveRunsOnly(e.target.checked)}
        />
        <span>Active agent run</span>
      </label>
      {filters.hasFilters && (
        <button
          type="button"
          className="kg-btn kg-btn-sm"
          onClick={filters.resetFilters}
        >
          Clear
        </button>
      )}
    </div>
  );
}
