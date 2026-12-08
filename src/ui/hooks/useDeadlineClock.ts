import { useEffect, useState } from "react";

/**
 * Return a live timestamp (`Date.now()`) that ticks while any ISO deadline is in the future,
 * ensuring countdowns and cooldown-expired UI controls refresh without external renders.
 */
export function useDeadlineClock(
  deadlines: readonly (string | null | undefined)[],
): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const earliestFutureMs = deadlines.reduce<number | null>((earliest, iso) => {
    if (!iso) return earliest;
    const ms = Date.parse(iso);
    if (Number.isNaN(ms) || ms <= nowMs) return earliest;
    return earliest === null ? ms : Math.min(earliest, ms);
  }, null);

  useEffect(() => {
    if (earliestFutureMs === null) return;
    const remainingMs = earliestFutureMs - Date.now();
    if (remainingMs <= 0) {
      setNowMs(Date.now());
      return;
    }
    const tickMs = Math.min(1000, remainingMs + 10);
    const timer = setTimeout(() => {
      setNowMs(Date.now());
    }, tickMs);
    return () => clearTimeout(timer);
  }, [earliestFutureMs, nowMs]);

  return nowMs;
}
