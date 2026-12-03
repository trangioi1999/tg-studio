import { setLang } from '../../i18n/translate';
import { LIMIT_HIT, LIMIT_WARN, limitLevel, limitView, limitsTitle } from './limits';
import { AccountLimits, LimitWindow } from '../../core/protocol';

const NOW = new Date(2026, 10, 5, 12, 0).getTime();
const w = (over: Partial<LimitWindow> = {}): LimitWindow => ({ id: 'five_hour', utilization: 0.234, resetsAt: NOW + 3600000, status: null, ...over });

describe('limitView', () => {
  it('names the windows and rounds the percent', () => {
    expect(limitView(w(), NOW)).toMatchObject({ name: '5 giờ', percent: 23, level: 'ok', reset: false });
    expect(limitView(w({ id: 'seven_day' }), NOW).name).toBe('7 ngày');
    expect(limitView(w({ id: '60_minutes' }), NOW).name).toBe('60 phút');
  });

  it('warns from 80 % and marks 100 % as over', () => {
    expect(limitView(w({ utilization: 0.8 }), NOW).level).toBe('warn');
    expect(limitView(w({ utilization: 1.2 }), NOW)).toMatchObject({ level: 'over', percent: 120 });
  });

  it('does not show an old percent after the window has reset', () => {
    expect(limitView(w({ utilization: 0.99, resetsAt: NOW - 1 }), NOW)).toMatchObject({ percent: 0, reset: true, level: 'ok' });
  });

  it('shows Kiro credits with the plan name, like Kiro does', () => {
    const kiro = limitView(w({ id: 'monthly', utilization: 334.17 / 2000, used: 334.17, limit: 2000, plan: 'Kiro Pro+' }), NOW);
    expect(kiro).toMatchObject({ name: 'Tháng', percent: 17, credits: { used: 334.17, limit: 2000 } });
    expect(kiro.label).toBe('Kiro Pro+ 334,17 / 2.000');
    expect(limitView(w(), NOW).label).toBe('5 giờ 23%');
  });

  it('writes Kiro credits in the chosen language', () => {
    const win = w({ id: 'monthly', utilization: 334.17 / 2000, used: 334.17, limit: 2000, plan: 'Kiro Pro+' });
    setLang('en');
    try {
      expect(limitView(win, NOW).label).toBe('Kiro Pro+ 334.17 / 2,000');
    } finally {
      setLang('vi');
    }
  });

  it('keeps the percent when no reset time is known', () => {
    expect(limitView(w({ resetsAt: null }), NOW)).toMatchObject({ percent: 23, reset: false });
  });
});

describe('limitsTitle', () => {
  const limits = (over: Partial<AccountLimits> = {}): AccountLimits => ({ agent: 'claude', windows: [w()], at: NOW - 5 * 60000, ...over });

  it('says how old the numbers are and when the window resets', () => {
    const title = limitsTitle(limits(), NOW);
    expect(title).toContain('đã dùng 23%');
    expect(title).toContain('reset lúc');
    expect(title).toContain('5 phút trước');
  });

  it('gives the credits in the tooltip', () => {
    const title = limitsTitle(limits({ agent: 'kiro', windows: [w({ id: 'monthly', utilization: 0.5, used: 1000, limit: 2000, plan: 'Kiro Pro+' })] }), NOW);
    expect(title).toContain('Kiro Pro+ · Tháng: đã dùng');
    expect(title).toContain('credit (50%)');
  });

  it('says a window has passed its reset', () => {
    expect(limitsTitle(limits({ windows: [w({ resetsAt: NOW - 1 })] }), NOW)).toContain('đã qua kỳ reset');
  });
});

describe('limits in English', () => {
  afterEach(() => setLang('vi'));
  it('names windows and writes the tooltip in the chosen language', () => {
    setLang('en');
    expect(limitView(w(), NOW).label).toBe('5h 23%');
    expect(limitView(w({ id: '60_minutes' }), NOW).name).toBe('60 min');
    const title = limitsTitle({ agent: 'claude', windows: [w()], at: NOW - 5 * 60000 }, NOW);
    expect(title).toContain('5h: 23% used, resets at');
    expect(title).toContain('5 minutes ago');
  });
});

describe('limitLevel', () => {
  it.each([
    [0.59, 'allowed', 'ok'], [LIMIT_WARN, 'allowed', 'warn'], [0.79, 'allowed', 'warn'],
    [LIMIT_HIT, 'allowed', 'hit'], [0.1, 'allowed_warning', 'warn'], [0.1, 'rejected', 'hit'],
  ] as const)('%s used, %s → %s', (utilization, status, level) => {
    expect(limitLevel({ utilization, status } as LimitWindow)).toBe(level);
  });
});
