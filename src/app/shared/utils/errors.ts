import type { AppError } from '../../core/protocol';
import { tryT } from '../../i18n/translate';

function isAppError(e: unknown): e is AppError {
  return !!e && typeof e === 'object' && typeof (e as AppError).code === 'string' && typeof (e as AppError).message === 'string';
}

/** Translated text of an error; falls back to the core's message when the code has no key. */
export function errorText(e: unknown): string {
  if (isAppError(e)) return (e.code !== 'unknown' && tryT(`err.${e.code}`, e.params ?? {})) || e.message;
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
  return e && typeof e === 'object' ? json(e) : String(e);
}

/** Anything else rejected as an object: its JSON, never `[object Object]`. */
function json(e: object): string {
  try {
    return JSON.stringify(e) ?? String(e);
  } catch {
    return Object.prototype.toString.call(e);
  }
}

/** The core's error code, or null for plain errors and strings. */
export function errorCode(e: unknown): string | null {
  return isAppError(e) ? e.code : null;
}

/** For the mock backend: an object shaped like the core's error. */
export function appError(code: string, message: string, params: Record<string, string | number> = {}): AppError {
  return { code, params, message };
}
