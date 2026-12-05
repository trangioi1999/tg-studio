import { AccountLimits, LimitWindow } from '../../core/protocol';

/**
 * How much of the plan's 5-hour window one question used: the account's reading when it
 * started (`start`), then the last reading its own run reported (`last`). A window that resets
 * mid-question adds what was used before the reset (`carried`) to what came after it.
 */
export interface TurnQuota { start: number; reset: number | null; carried: number; last: number | null }

const WINDOW = 'five_hour';

/** The question's starting point, from the account's latest limits; null when none is known. */
export function quotaStart(limits: AccountLimits | undefined): TurnQuota | null {
  const w = limits?.windows.find((x) => x.id === WINDOW);
  return w ? { start: w.utilization, reset: w.resetsAt, carried: 0, last: null } : null;
}

/** `q` after a `limits` event of the question's own run. */
export function quotaReading(q: TurnQuota, windows: LimitWindow[]): TurnQuota {
  const w = windows.find((x) => x.id === WINDOW);
  if (!w) return q;
  if (q.reset !== null && w.resetsAt !== null && w.resetsAt !== q.reset) {
    return { start: 0, reset: w.resetsAt, carried: q.carried + Math.max(0, (q.last ?? q.start) - q.start), last: w.utilization };
  }
  return { ...q, reset: q.reset ?? w.resetsAt, last: w.utilization };
}

/** Percent used, rounded to 2 decimal places, or null without a reading from the question's run. */
export function quotaPercent(q: TurnQuota | null | undefined): number | null {
  if (!q || q.last === null) return null;
  return Math.max(0, Math.round((q.carried + q.last - q.start) * 10_000) / 100);
}
