import { AccountLimits, LimitWindow } from '../../core/protocol';
import { fmtDate, fmtNumber, fmtTime } from '../../shared/utils/format';
import { t, type I18nKey } from '../../i18n/translate';

const NAMES: Record<string, I18nKey> = { five_hour: 'usage.lim.fiveHour', seven_day: 'usage.lim.sevenDay', monthly: 'usage.lim.monthly', bonus: 'usage.lim.bonus' };

function windowName(id: string): string {
  if (NAMES[id]) return t(NAMES[id]);
  const minutes = /^(\d+)_minutes$/.exec(id);
  return minutes ? t('usage.lim.minutes', { n: Number(minutes[1]) }) : id;
}

export interface LimitView {
  id: string;
  name: string;
  /** Whole percent used; 0 once the window has reset. */
  percent: number;
  /** The window ended after this number was reported, so the percent is not current. */
  reset: boolean;
  level: 'ok' | 'warn' | 'over';
  resetsAt: number | null;
  /** What the status bar shows: "5 giờ 8%", or credits "Kiro Pro+ 334,17 / 2.000". */
  label: string;
  /** Credits used and allowed, when the agent counts credits. */
  credits: { used: number; limit: number } | null;
}

const num = (n: number) => fmtNumber(n, { maximumFractionDigits: 2 });

export function limitView(w: LimitWindow, now: number): LimitView {
  const reset = w.resetsAt !== null && w.resetsAt <= now;
  const percent = reset ? 0 : Math.round(w.utilization * 100);
  const name = windowName(w.id);
  const credits = typeof w.used === 'number' && typeof w.limit === 'number' ? { used: w.used, limit: w.limit } : null;
  const label = reset ? t('usage.lim.reset', { name })
    : credits ? `${w.plan || name} ${num(credits.used)} / ${num(credits.limit)}`
    : `${name} ${percent}%`;
  return {
    id: w.id,
    name,
    percent,
    reset,
    level: percent >= 100 ? 'over' : percent >= 80 ? 'warn' : 'ok',
    resetsAt: w.resetsAt,
    label,
    credits,
  };
}

function clock(ms: number): string {
  return `${fmtTime(ms)} ${fmtDate(ms, { day: 'numeric', month: 'numeric' })}`;
}

/** Numbers are only as fresh as the agent's last report, so the tooltip says when that was. */
export function limitsTitle(limits: AccountLimits, now: number): string {
  const lines = limits.windows.map((w) => {
    const v = limitView(w, now);
    if (v.reset) return t('usage.lim.resetTitle', { name: v.name });
    const used = v.credits ? `${num(v.credits.used)} / ${num(v.credits.limit)} credit (${v.percent}%)` : `${v.percent}%`;
    const resetAt = v.resetsAt ? t('usage.lim.resetAt', { time: clock(v.resetsAt) }) : '';
    return `${w.plan ? `${w.plan} · ` : ''}${t('usage.lim.used', { name: v.name, used })}${resetAt}`;
  });
  const minutes = Math.max(0, Math.round((now - limits.at) / 60000));
  const age = minutes < 1 ? t('usage.lim.justNow') : minutes < 60 ? t('usage.minutesAgo', { n: minutes }) : t('usage.at', { time: clock(limits.at) });
  return [...lines, t('usage.lim.footer', { age })].join('\n');
}

/** Plan-limit colour (docs/06 §2.5): ≥ 60 % amber, ≥ 80 % or refused red. Bar and number both follow it. */
export const LIMIT_WARN = 0.6;
export const LIMIT_HIT = 0.8;
export function limitLevel(w: Pick<LimitWindow, 'status' | 'utilization'>): 'ok' | 'warn' | 'hit' {
  if (w.status === 'rejected' || w.utilization >= LIMIT_HIT) return 'hit';
  return w.status === 'allowed_warning' || w.utilization >= LIMIT_WARN ? 'warn' : 'ok';
}
