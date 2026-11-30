import { isDevMode, signal } from '@angular/core';
import { en } from './en';
import { vi as viDict } from './vi';

export type Lang = 'vi' | 'en';
export type I18nKey = keyof typeof viDict;
export type I18nParams = Record<string, string | number>;

const dictionaries: Record<Lang, Record<I18nKey, string>> = { vi: viDict, en };
const current = signal<Lang>('vi');

/** The language in use. Reading it inside a template or `computed` makes that redraw when it changes. */
export const lang = current.asReadonly();

/** Called by `I18nService`; tests call it directly. */
export function setLang(l: Lang): void {
  current.set(l);
}

export function locale(): 'vi-VN' | 'en-US' {
  return current() === 'en' ? 'en-US' : 'vi-VN';
}

const warned = new Set<string>();

/** Translate; unknown key returns the key itself (and console.warn once in dev). */
export function t(key: I18nKey, params?: I18nParams): string {
  const text = tryT(key, params);
  if (text !== null) return text;
  if (isDevMode() && !warned.has(key)) {
    warned.add(key);
    console.warn(`i18n: thiếu khoá ${key}`);
  }
  return key;
}

/** For codes coming from Rust: null when there is no such key. */
export function tryT(key: string, params?: I18nParams): string | null {
  const dict = dictionaries[current()];
  if (!Object.hasOwn(dict, key)) return null;
  return format(dict[key as I18nKey], params ?? {});
}

/** Fills `{name}` and `{n, plural, one {# file} other {# files}}` (only `one`/`other`; `#` is the number in `locale()`). */
function format(message: string, params: I18nParams): string {
  if (!message.includes('{')) return message;
  let out = '';
  let i = 0;
  while (i < message.length) {
    const open = message.indexOf('{', i);
    if (open < 0) { out += message.slice(i); break; }
    out += message.slice(i, open);
    const close = matching(message, open);
    if (close < 0) { out += message.slice(open); break; }
    out += placeholder(message.slice(open + 1, close), params);
    i = close + 1;
  }
  return out;
}

function matching(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

function placeholder(body: string, params: I18nParams): string {
  const plural = /^\s*(\w+)\s*,\s*plural\s*,([\s\S]*)$/.exec(body);
  if (!plural) {
    const name = body.trim();
    return name in params ? String(params[name]) : `{${body}}`;
  }
  const [, name, rest] = plural;
  const value = Number(params[name]);
  const forms = new Map<string, string>();
  const pattern = /\s*(\w+)\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(rest))) {
    const open = match.index + match[0].length - 1;
    const close = matching(rest, open);
    if (close < 0) break;
    forms.set(match[1], rest.slice(open + 1, close));
    pattern.lastIndex = close + 1;
  }
  const category = new Intl.PluralRules(locale()).select(value) === 'one' ? 'one' : 'other';
  const form = forms.get(category) ?? forms.get('other') ?? '';
  const number = Number.isFinite(value) ? new Intl.NumberFormat(locale()).format(value) : String(params[name] ?? '');
  return format(form.replace(/#/g, number), params);
}
