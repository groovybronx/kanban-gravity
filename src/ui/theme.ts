import type { CSSProperties } from "react";
import type {
  AgentRun,
  AgentRunStatus,
  Board,
  CardPriority,
  Message,
  PendingInstructionStatus,
  StageColor,
} from "../shared/types.js";

export interface StagePalette {
  hex: string;
  glow: string;
  chipClass: string;
  barStart: string;
  barEnd: string;
  btnBg: string;
  btnBorder: string;
  btnText: string;
}

export const STAGE_COLOR_KEYS: readonly StageColor[] = [
  "slate",
  "blue",
  "teal",
  "amber",
  "violet",
  "cyan",
  "emerald",
] as const;

export const STAGE_COLORS: Record<StageColor, StagePalette> = {
  slate: {
    hex: "#94a3b8",
    glow: "rgba(148, 163, 184, 0.35)",
    chipClass: "chip-slate",
    barStart: "#64748b",
    barEnd: "#94a3b8",
    btnBg: "rgba(148, 163, 184, 0.14)",
    btnBorder: "rgba(148, 163, 184, 0.38)",
    btnText: "#cbd5e1",
  },
  blue: {
    hex: "#3b82f6",
    glow: "rgba(59, 130, 246, 0.45)",
    chipClass: "chip-blue",
    barStart: "#2563eb",
    barEnd: "#38bdf8",
    btnBg: "rgba(59, 130, 246, 0.18)",
    btnBorder: "rgba(96, 165, 250, 0.46)",
    btnText: "#93c5fd",
  },
  teal: {
    hex: "#14b8a6",
    glow: "rgba(20, 184, 166, 0.45)",
    chipClass: "chip-teal",
    barStart: "#0d9488",
    barEnd: "#5eead4",
    btnBg: "rgba(20, 184, 166, 0.18)",
    btnBorder: "rgba(45, 212, 191, 0.46)",
    btnText: "#5eead4",
  },
  amber: {
    hex: "#f59e0b",
    glow: "rgba(245, 158, 11, 0.45)",
    chipClass: "chip-amber",
    barStart: "#d97706",
    barEnd: "#fcd34d",
    btnBg: "rgba(245, 158, 11, 0.16)",
    btnBorder: "rgba(251, 191, 36, 0.46)",
    btnText: "#fcd34d",
  },
  violet: {
    hex: "#8b5cf6",
    glow: "rgba(139, 92, 246, 0.45)",
    chipClass: "chip-violet",
    barStart: "#7c3aed",
    barEnd: "#c4b5fd",
    btnBg: "rgba(139, 92, 246, 0.18)",
    btnBorder: "rgba(167, 139, 250, 0.46)",
    btnText: "#c4b5fd",
  },
  cyan: {
    hex: "#06b6d4",
    glow: "rgba(6, 182, 212, 0.45)",
    chipClass: "chip-cyan",
    barStart: "#0891b2",
    barEnd: "#67e8f9",
    btnBg: "rgba(6, 182, 212, 0.18)",
    btnBorder: "rgba(34, 211, 238, 0.46)",
    btnText: "#67e8f9",
  },
  emerald: {
    hex: "#10b981",
    glow: "rgba(16, 185, 129, 0.45)",
    chipClass: "chip-emerald",
    barStart: "#059669",
    barEnd: "#6ee7b7",
    btnBg: "rgba(16, 185, 129, 0.18)",
    btnBorder: "rgba(52, 211, 153, 0.46)",
    btnText: "#6ee7b7",
  },
};

export const PRIORITY_TOKENS: Record<
  CardPriority,
  { label: string; chipClass: string }
> = {
  critical: { label: "Critical", chipClass: "chip-rose" },
  high: { label: "High", chipClass: "chip-amber" },
  medium: { label: "Medium", chipClass: "chip-blue" },
  low: { label: "Low", chipClass: "chip-slate" },
};

export const AGENT_RUN_BADGE: Record<
  AgentRunStatus,
  { label: string; compactLabel?: string; chipClass: string }
> = {
  queued: {
    label: "Queued",
    compactLabel: "Run queued",
    chipClass: "chip-slate",
  },
  running: {
    label: "Running",
    compactLabel: "Agent running",
    chipClass: "chip-blue",
  },
  awaiting_review: {
    label: "Awaiting Review",
    compactLabel: "Awaiting review",
    chipClass: "chip-amber",
  },
  approved: {
    label: "Approved",
    compactLabel: "Run approved",
    chipClass: "chip-emerald",
  },
  failed: {
    label: "Failed",
    compactLabel: "Run failed",
    chipClass: "chip-rose",
  },
  blocked: {
    label: "Blocked",
    compactLabel: "Run blocked",
    chipClass: "chip-rose",
  },
};

export function getStageAccentStyle(
  token: Pick<StagePalette, "hex" | "glow">,
  extra?: CSSProperties,
): CSSProperties {
  return {
    "--accent-color": token.hex,
    "--accent-glow": token.glow,
    ...extra,
  } as CSSProperties;
}

export function getActionBtnStyle(
  token: Pick<StagePalette, "btnBg" | "btnBorder" | "btnText" | "glow">,
): CSSProperties {
  return {
    "--btn-bg": token.btnBg,
    "--btn-border": token.btnBorder,
    "--btn-text": token.btnText,
    "--btn-glow": token.glow,
  } as CSSProperties;
}

export const INSTRUCTION_BADGE: Record<
  PendingInstructionStatus,
  { label: string; chipClass: string }
> = {
  queued: { label: "Queued", chipClass: "chip-amber" },
  sending: { label: "Sending…", chipClass: "chip-blue" },
  delivered: { label: "Delivered", chipClass: "chip-blue" },
  delivery_unknown: { label: "Delivery uncertain", chipClass: "chip-amber" },
  acknowledged: { label: "Acknowledged", chipClass: "chip-emerald" },
  failed: { label: "Failed", chipClass: "chip-rose" },
};

export const AUTHOR_BADGE: Record<
  Message["authorType"],
  { label: string; chipClass: string }
> = {
  user: { label: "You", chipClass: "chip-teal" },
  agent: { label: "Agent", chipClass: "chip-violet" },
  system: { label: "System", chipClass: "chip-slate" },
};

/** Return the most recently started AgentRun per taskId. */
export function latestRunByTask(board: Board): Map<string, AgentRun> {
  const map = new Map<string, AgentRun>();
  for (const run of board.agentRuns) {
    const existing = map.get(run.taskId);
    if (!existing || run.startedAt > existing.startedAt) {
      map.set(run.taskId, run);
    }
  }
  return map;
}

export function formatRelativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) {
    return "just now";
  }
  const sec = Math.floor(diffMs / 1000);
  if (sec < 45) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export interface RetryCooldownDisplay {
  isCoolingDown: boolean;
  label: string;
}

/**
 * Format an instruction's `nextRetryAt` deadline into an explicit manual-retry diagnostic.
 */
export function formatRetryCooldown(
  nextRetryAt: string | null | undefined,
  nowMs: number = Date.now(),
): RetryCooldownDisplay {
  if (!nextRetryAt) {
    return { isCoolingDown: false, label: "Retry available" };
  }
  const targetMs = Date.parse(nextRetryAt);
  if (Number.isNaN(targetMs) || targetMs <= nowMs) {
    return { isCoolingDown: false, label: "Retry available" };
  }
  const remainingSec = Math.ceil((targetMs - nowMs) / 1000);
  const duration =
    remainingSec < 60
      ? `${remainingSec}s`
      : `${Math.floor(remainingSec / 60)}m ${remainingSec % 60}s`;
  return {
    isCoolingDown: true,
    label: `Retry available in ${duration}`,
  };
}
