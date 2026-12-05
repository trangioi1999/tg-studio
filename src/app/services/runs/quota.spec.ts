import { AccountLimits, LimitWindow } from '../../core/protocol';
import { quotaPercent, quotaReading, quotaStart } from './quota';

const win = (utilization: number, resetsAt: number | null = 1000, id = 'five_hour'): LimitWindow => ({ id, utilization, resetsAt, status: null });
const acct = (...windows: LimitWindow[]): AccountLimits => ({ agent: 'claude', windows, at: 1 });

describe('quota', () => {
  it('has no starting point without a 5-hour window', () => {
    expect(quotaStart(undefined)).toBeNull();
    expect(quotaStart(acct(win(0.2, 1, 'seven_day')))).toBeNull();
  });

  it('counts what the question used to 2 decimal places', () => {
    const q = quotaStart(acct(win(0.05, 1, 'seven_day'), win(0.41)))!;
    expect(quotaPercent(q)).toBeNull();
    expect(quotaPercent(quotaReading(q, [win(0.44)]))).toBe(3);
    expect(quotaPercent(quotaReading(q, [win(0.4125)]))).toBe(0.25);
    expect(quotaPercent(quotaReading(q, [win(0.41)]))).toBe(0);
    expect(quotaReading(q, [win(0.5, 1, 'seven_day')])).toEqual(q);
  });

  it('adds the part before a reset of the window to the part after it', () => {
    let q = quotaStart(acct(win(0.97, 1000)))!;
    q = quotaReading(q, [win(0.99, 1000)]);
    q = quotaReading(q, [win(0.02, 2000)]);
    expect(quotaPercent(q)).toBe(4);
    expect(quotaPercent(quotaReading(q, [win(0.03, 2000)]))).toBe(5);
  });

  it('never goes below zero', () => {
    expect(quotaPercent(quotaReading(quotaStart(acct(win(0.5)))!, [win(0.48)]))).toBe(0);
  });
});
