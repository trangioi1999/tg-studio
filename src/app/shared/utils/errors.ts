import type { AppError } from '../../core/protocol';
import { t, tryT } from '../../i18n/translate';

function isAppError(e: unknown): e is AppError {
  return !!e && typeof e === 'object' && typeof (e as AppError).code === 'string' && typeof (e as AppError).message === 'string';
}

/** Translated text of an error; falls back to the core's message when the code has no key. */
export function errorText(e: unknown): string {
  if (isAppError(e)) {
    const text = e.code !== 'unknown' && tryT(`err.${e.code}`, e.params ?? {});
    return text ? text + adapterLog(e.params) : e.message;
  }
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
  return e && typeof e === 'object' ? json(e) : String(e);
}

/** An adapter that failed to open hands its last log lines (`params.log`, Rust `with_adapter_log`). */
function adapterLog(params: AppError['params'] | undefined): string {
  const log = params?.['log'];
  if (typeof log !== 'string' || !log) return '';
  const hint = params?.['hint'] === 'claudeExe' ? `\n\n${t('common.claudeExeHint')}` : '';
  return `${hint}\n\n${t('common.adapterLog')}\n${log}`;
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
