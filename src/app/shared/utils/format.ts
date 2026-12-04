import { locale, t } from '../../i18n/translate';

// Usage redraws call these many times per frame, so each locale + options pair builds its formatter once.
const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function cached<F>(cache: Map<string, F>, opts: object | undefined, make: (loc: string) => F): F {
  const loc = locale();
  const key = loc + JSON.stringify(opts ?? {});
  let f = cache.get(key);
  if (!f) cache.set(key, (f = make(loc)));
  return f;
}

/** A number in the UI language: 1.234,5 (vi) or 1,234.5 (en). */
export function fmtNumber(n: number, opts?: Intl.NumberFormatOptions): string {
  return cached(numberFormats, opts, (loc) => new Intl.NumberFormat(loc, opts)).format(n);
}

/** A date or time in the UI language. */
export function fmtDate(ms: number, opts: Intl.DateTimeFormatOptions): string {
  return cached(dateFormats, opts, (loc) => new Intl.DateTimeFormat(loc, opts)).format(ms);
}

/** 15:07 or 15:07:09, 24-hour in both languages. */
export function fmtTime(ms: number, seconds = false): string {
  return fmtDate(ms, seconds
    ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }
    : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(n >= 100_000 ? 0 : 1) + 'k';
  return String(n);
}

export function fmtUsd(n: number | null): string {
  if (n === null) return '—';
  if (n > 0 && n < 0.01) return '<$0.01';
  return '$' + n.toFixed(2);
}

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** 104 MB, 1.2 GB: resident memory, in the units Activity Monitor and Task Manager use. */
export function fmtBytes(n: number): string {
  const mb = n / (1024 * 1024);
  if (mb < 1) return '<1 MB';
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(mb < 10 * 1024 ? 1 : 0)} GB`;
}

/** Percent of one core, as Activity Monitor shows it: 0.4%, 12%, 180%. */
export function fmtCpu(pct: number): string {
  if (pct < 0.05) return '0%';
  return pct < 10 ? `${pct.toFixed(1).replace(/\.0$/, '')}%` : `${Math.round(pct)}%`;
}

/** "vừa xong", "5 phút trước", "3 giờ trước". */
export function agoText(ms: number, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - ms) / 60_000));
  if (min < 1) return t('common.justNow');
  if (min < 60) return t('common.minAgo', { n: min });
  return t('common.hAgo', { n: Math.round(min / 60) });
}
