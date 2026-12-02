import { looksSecret, parseConfigPaste, skipReason } from './config-paste';

const MOCKUP = `{
  "env": {
    "ANTHROPIC_BASE_URL": "https://tg-gateway.an.workers.dev",
    "ANTHROPIC_AUTH_TOKEN": "tgw_9f2c_e81a",
    "ANTHROPIC_MODEL": "claude-sonnet-4-5",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "claude-haiku-4-5",
    "ANTHROPIC_CUSTOM_HEADERS": "CF-Access-Client-Id: 3a1.access\\nCF-Access-Client-Secret: 77b",
    "API_TIMEOUT_MS": "600000",
    "NODE_OPTIONS": "--require ./hook.js"
  },
  "model": "claude-sonnet-4-5",
  "permissions": { "defaultMode": "bypassPermissions" }
}`;

describe('parseConfigPaste', () => {
  it('splits the mockup paste into nine items with secrets and skips', () => {
    const { items, error } = parseConfigPaste(MOCKUP);
    expect(error).toBeUndefined();
    expect(items.map((i) => i.key)).toEqual([
      'ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
      'ANTHROPIC_CUSTOM_HEADERS', 'API_TIMEOUT_MS', 'NODE_OPTIONS', 'model', 'permissions.defaultMode',
    ]);
    const by = (k: string) => items.find((i) => i.key === k)!;
    expect(by('ANTHROPIC_AUTH_TOKEN').secret).toBe(true);
    expect(by('ANTHROPIC_CUSTOM_HEADERS').secret).toBe(true);
    expect(by('ANTHROPIC_BASE_URL').secret).toBe(false);
    expect(by('NODE_OPTIONS').skipped).toBe('process');
    expect(by('permissions.defaultMode').skipped).toBe('permissions');
    expect(by('model').target).toBe('settings');
    expect(by('ANTHROPIC_MODEL').target).toBe('env');
  });

  it('reads .env lines with export, quotes and comments', () => {
    const { items } = parseConfigPaste('# gateway\nexport ANTHROPIC_BASE_URL="https://gw.example"\nANTHROPIC_API_KEY=\'sk-1\'\n\nAPI_TIMEOUT_MS=600000');
    expect(items.map((i) => [i.key, i.value, i.secret])).toEqual([
      ['ANTHROPIC_BASE_URL', 'https://gw.example', false],
      ['ANTHROPIC_API_KEY', 'sk-1', true],
      ['API_TIMEOUT_MS', '600000', false],
    ]);
  });

  it('points at the broken line of bad JSON', () => {
    const { items, error } = parseConfigPaste('{\n  "env": {\n    "A": "1",\n  }\n}');
    expect(items).toEqual([]);
    expect(error?.line).toBe(4);
  });

  it('turns numbers and booleans into text and reads a flat object as env', () => {
    const { items } = parseConfigPaste('{"API_TIMEOUT_MS": 600000, "DISABLE_TELEMETRY": true}');
    expect(items.map((i) => [i.key, i.value, i.target])).toEqual([['API_TIMEOUT_MS', '600000', 'env'], ['DISABLE_TELEMETRY', 'true', 'env']]);
  });

  it('is empty for blank input', () => {
    expect(parseConfigPaste('   ')).toEqual({ items: [] });
  });

  it('skips command helpers, BASH_ENV and a stray env setting', () => {
    const { items } = parseConfigPaste('{"awsAuthRefresh": "aws sso login", "awsCredentialExport": "x", "otelHeadersHelper": "y", "env": ["A=1"]}');
    const by = (k: string) => items.find((i) => i.key === k)!;
    expect(by('awsAuthRefresh').skipped).toBe('permissions');
    expect(by('awsCredentialExport').skipped).toBe('permissions');
    expect(by('otelHeadersHelper').skipped).toBe('permissions');
    expect(by('env').skipped).toBe('env');
    expect(skipReason('env.FOO')).toBe('env');
    expect(skipReason('BASH_ENV')).toBe('process');
    expect(skipReason('environment')).toBeUndefined();
  });

  it('treats custom headers and auth-looking values as secret', () => {
    expect(looksSecret('ANTHROPIC_CUSTOM_HEADERS', 'X-Team: a')).toBe(true);
    expect(looksSecret('EXTRA', 'Authorization: Bearer x')).toBe(true);
    expect(looksSecret('EXTRA', 'Cookie: s=1')).toBe(true);
    const { items } = parseConfigPaste('{"env": {"ANTHROPIC_CUSTOM_HEADERS": "Authorization: Bearer x"}}');
    expect(items[0].secret).toBe(true);
    expect(looksSecret('ANTHROPIC_BASE_URL', 'https://gw')).toBe(false);
  });

  it('strips inline comments from .env values', () => {
    const { items } = parseConfigPaste('URL=https://gw # prod\nA=b#c\nKEY_Q="v" # c\nS=\'x # y\'');
    expect(items.map((i) => [i.key, i.value])).toEqual([['URL', 'https://gw'], ['A', 'b#c'], ['KEY_Q', 'v'], ['S', 'x # y']]);
  });

  it('reports a top-level JSON array as an error', () => {
    const { items, error } = parseConfigPaste('[{"A": "1"}]');
    expect(items).toEqual([]);
    expect(error?.message).toBe('accounts.pasteNotObject');
  });
});
