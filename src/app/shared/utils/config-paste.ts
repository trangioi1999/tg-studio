import type { I18nKey } from '../../i18n/translate';

/** Why a pasted key is not kept; the core drops the same keys again (`accounts::blocked`). */
export type SkipReason = 'process' | 'permissions' | 'config' | 'env';

export interface PastedItem {
  key: string;
  value: string;
  target: 'env' | 'settings';
  secret: boolean;
  skipped?: SkipReason;
}

export interface PasteResult {
  items: PastedItem[];
  error?: { line: number; message: I18nKey };
}

const SETTINGS_BLOCKED = ['permissions', 'hooks', 'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'otelHeadersHelper', 'statusLine', 'mcpServers'];
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD)/i;
const SECRET_VALUE = /(secret|token|api[-_]?key|password|authorization|cookie)\s*[:=]|\bbearer\s+\S/i;
/** Keys whose value is always kept in the keychain (headers often carry credentials). */
const ALWAYS_SECRET = ['ANTHROPIC_CUSTOM_HEADERS'];

export function skipReason(key: string): SkipReason | undefined {
  const upper = key.toUpperCase();
  if (['PATH', 'NODE_OPTIONS', 'HOME', 'SHELL', 'BASH_ENV'].includes(upper) || upper.startsWith('DYLD_') || upper.startsWith('LD_')) return 'process';
  if (upper === 'CLAUDE_CONFIG_DIR' || upper === 'CODEX_HOME') return 'config';
  const root = key.split('.')[0];
  if (SETTINGS_BLOCKED.includes(root)) return 'permissions';
  if (root === 'env') return 'env';
  return undefined;
}

export function looksSecret(key: string, value: string): boolean {
  return ALWAYS_SECRET.includes(key.toUpperCase()) || SECRET_NAME.test(key) || SECRET_VALUE.test(value);
}

function item(key: string, raw: unknown, target: PastedItem['target']): PastedItem {
  const value = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const skipped = skipReason(key);
  return { key, value, target, secret: looksSecret(key, value), ...(skipped ? { skipped } : {}) };
}

/** Nested settings become dotted keys (`permissions.defaultMode`); arrays stay one value. */
function flatten(prefix: string, value: unknown, out: PastedItem[]): void {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) flatten(prefix ? `${prefix}.${k}` : k, v, out);
  } else {
    out.push(item(prefix, value, 'settings'));
  }
}

function lineOf(text: string, error: unknown): number {
  const message = error instanceof Error ? error.message : '';
  const line = /line (\d+)/.exec(message);
  if (line) return Number(line[1]);
  const position = /position (\d+)/.exec(message);
  if (position) return text.slice(0, Number(position[1])).split('\n').length;
  return 1;
}

/** A quoted value ends at its closing quote; an unquoted one at ` #` (a `#` inside a word stays). */
function envValue(raw: string): string {
  const quote = raw[0];
  if (quote === '"' || quote === "'") {
    const end = raw.indexOf(quote, 1);
    if (end > 0) return raw.slice(1, end);
  }
  const comment = raw.search(/\s#/);
  return (comment >= 0 ? raw.slice(0, comment) : raw).trim();
}

function parseEnvFile(text: string): PastedItem[] {
  const items: PastedItem[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    items.push(item(line.slice(0, eq).trim(), envValue(line.slice(eq + 1).trim()), 'env'));
  }
  return items;
}

/**
 * A pasted `settings.json` (its `env` block becomes environment variables, other keys
 * settings), a flat JSON object of variables, or a `.env` file, as rows for the table.
 */
export function parseConfigPaste(text: string): PasteResult {
  const trimmed = text.trim();
  if (!trimmed) return { items: [] };
  if (trimmed.startsWith('[')) return { items: [], error: { line: 1, message: 'accounts.pasteNotObject' } };
  if (!trimmed.startsWith('{')) return { items: parseEnvFile(trimmed) };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch (e) {
    return { items: [], error: { line: lineOf(trimmed, e), message: 'accounts.pasteInvalid' } };
  }
  const root = value as Record<string, unknown>;
  const items: PastedItem[] = [];
  const env = root['env'];
  const hasEnv = env && typeof env === 'object' && !Array.isArray(env);
  if (hasEnv) for (const [k, v] of Object.entries(env as Record<string, unknown>)) items.push(item(k, v, 'env'));
  for (const [k, v] of Object.entries(root)) {
    if (k === 'env' && hasEnv) continue;
    // A flat object of variables (no `env` block): every key is one.
    if (!hasEnv && /^[A-Z][A-Z0-9_]*$/.test(k)) items.push(item(k, v, 'env'));
    else flatten(k, v, items);
  }
  return { items };
}
