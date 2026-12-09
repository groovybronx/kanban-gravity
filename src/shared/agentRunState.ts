import type { AgentRunStatus } from "./types.js";

/**
 * Single source of truth for AgentRun status semantics (Addendum A).
 *
 * - `queued`: Scheduled/created for a task, not yet executing.
 * - `running`: Actively executing.
 * - `blocked`: Suspended awaiting explicit human or external unblocking (non-executing, non-terminal).
 * - `awaiting_review`: Execution finished; awaiting explicit human approval/rejection.
 * - `approved`: Terminal human-approved completion.
 * - `failed`: Terminal failure or human rejection.
 */
export const AGENT_RUN_STATUS_SEMANTICS = {
  queued: {
    active: true,
    concurrencyExclusive: true,
    executing: false,
    resumable: true,
    terminal: false,
    requiresHumanIntervention: false,
    description: "Scheduled for execution; not yet started.",
  },
  running: {
    active: true,
    concurrencyExclusive: true,
    executing: true,
    resumable: false,
    terminal: false,
    requiresHumanIntervention: false,
    description: "Currently executing.",
  },
  blocked: {
    active: true,
    concurrencyExclusive: true,
    executing: false,
    resumable: true,
    terminal: false,
    requiresHumanIntervention: true,
    description:
      "Suspended awaiting explicit human or external unblocking; prevents starting a competing run.",
  },
  awaiting_review: {
    active: true,
    concurrencyExclusive: false,
    executing: false,
    resumable: false,
    terminal: false,
    requiresHumanIntervention: true,
    description:
      "Execution completed; awaiting explicit human approval or rejection.",
  },
  approved: {
    active: false,
    concurrencyExclusive: false,
    executing: false,
    resumable: false,
    terminal: true,
    requiresHumanIntervention: false,
    description: "Terminal success approved by a human reviewer.",
  },
  failed: {
    active: false,
    concurrencyExclusive: false,
    executing: false,
    resumable: false,
    terminal: true,
    requiresHumanIntervention: false,
    description: "Terminal failure or human rejection.",
  },
} as const satisfies Record<
  AgentRunStatus,
  {
    active: boolean;
    concurrencyExclusive: boolean;
    executing: boolean;
    resumable: boolean;
    terminal: boolean;
    requiresHumanIntervention: boolean;
    description: string;
  }
>;

export const AGENT_RUN_ACTIVE_STATUSES: readonly AgentRunStatus[] = (
  Object.keys(AGENT_RUN_STATUS_SEMANTICS) as AgentRunStatus[]
).filter((status) => AGENT_RUN_STATUS_SEMANTICS[status].active);

export const AGENT_RUN_CONCURRENCY_EXCLUSIVE_STATUSES: readonly AgentRunStatus[] =
  (Object.keys(AGENT_RUN_STATUS_SEMANTICS) as AgentRunStatus[]).filter(
    (status) => AGENT_RUN_STATUS_SEMANTICS[status].concurrencyExclusive,
  );

export const AGENT_RUN_TERMINAL_STATUSES: readonly AgentRunStatus[] = (
  Object.keys(AGENT_RUN_STATUS_SEMANTICS) as AgentRunStatus[]
).filter((status) => AGENT_RUN_STATUS_SEMANTICS[status].terminal);

export const AGENT_RUN_RESUMABLE_STATUSES: readonly AgentRunStatus[] = (
  Object.keys(AGENT_RUN_STATUS_SEMANTICS) as AgentRunStatus[]
).filter((status) => AGENT_RUN_STATUS_SEMANTICS[status].resumable);

export const AGENT_RUN_HUMAN_INTERVENTION_STATUSES: readonly AgentRunStatus[] =
  (Object.keys(AGENT_RUN_STATUS_SEMANTICS) as AgentRunStatus[]).filter(
    (status) => AGENT_RUN_STATUS_SEMANTICS[status].requiresHumanIntervention,
  );

export type AgentRunTransitionActor = "agent" | "user" | "system";

const ALLOWED_AGENT_RUN_TRANSITIONS: Record<
  AgentRunStatus,
  readonly AgentRunStatus[]
> = {
  queued: ["queued", "running", "blocked", "failed"],
  running: ["running", "awaiting_review", "blocked", "failed"],
  blocked: ["blocked", "running", "queued", "failed"],
  awaiting_review: ["approved", "failed"],
  approved: [],
  failed: [],
};

export interface ValidateAgentRunTransitionOptions {
  actor?: AgentRunTransitionActor;
  /** Explicit justification required when cancelling/failing a `queued` run. */
  reason?: string | null;
}

export function validateAgentRunTransition(
  from: AgentRunStatus,
  to: AgentRunStatus,
  options: ValidateAgentRunTransitionOptions = {},
):
  | { ok: true }
  | {
      ok: false;
      code: "INVALID_STATE" | "FORBIDDEN_TRANSITION";
      message: string;
    } {
  const actor = options.actor ?? "agent";

  if (AGENT_RUN_STATUS_SEMANTICS[from].terminal) {
    return {
      ok: false,
      code: "INVALID_STATE",
      message: `AgentRun cannot transition from terminal status "${from}" to "${to}".`,
    };
  }

  if (to === "approved" && actor !== "user") {
    return {
      ok: false,
      code: "FORBIDDEN_TRANSITION",
      message:
        "Agent runs can only be approved via human review (agent_approve_run).",
    };
  }

  if (!ALLOWED_AGENT_RUN_TRANSITIONS[from].includes(to)) {
    return {
      ok: false,
      code: "INVALID_STATE",
      message: `Illegal AgentRun transition from "${from}" to "${to}".`,
    };
  }

  if (from === "queued" && to === "failed" && !options.reason?.trim()) {
    return {
      ok: false,
      code: "INVALID_STATE",
      message:
        'Transitioning a "queued" AgentRun to "failed" requires an explicit error or cancellation reason.',
    };
  }

  return { ok: true };
}
