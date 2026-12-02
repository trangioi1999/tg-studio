import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../../core/backend';
import { MockBackend } from '../../../core/mock/mock-backend';
import { AccountsService } from '../../../services/agents/accounts.service';
import { AccountsPanel } from './accounts-panel';
import { AccountDialog } from './account-dialog';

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
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('AccountsPanel', () => {
  let backend: MockBackend;
  beforeEach(() => {
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => TestBed.resetTestingModule());

  it('shows the cc-gateway row only for accounts that have one set up', async () => {
    const fixture = TestBed.createComponent(AccountsPanel);
    fixture.detectChanges();
    const accounts = TestBed.inject(AccountsService);
    await accounts.refresh();
    const plain = { id: 'c0ffee00c0ffee00c0ffee00c0ffee07', agent: 'claude' as const, name: 'Mới', kind: 'subscription' as const, items: [], viaGateway: null, createdAt: 7 };
    const blank = { ...plain, id: 'c0ffee00c0ffee00c0ffee00c0ffee08', name: 'Trống', viaGateway: { url: '', enabled: false } };
    accounts.state.update((s) => ({ ...s, accounts: [...s.accounts, plain, blank] }));
    await settle();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const rows = [...root.querySelectorAll('[data-agent="claude"] .ac-row')];
    const via = (name: string) => rows.find((r) => r.querySelector('.ac-name strong')?.textContent?.trim() === name)!.querySelector('.ac-via');
    expect(via('Công việc')).not.toBeNull();
    expect(via('Mới')).toBeNull();
    expect(via('Trống')).toBeNull();
  });

  it('lists Claude accounts with the default first and switches on Dùng', async () => {
    const fixture = TestBed.createComponent(AccountsPanel);
    fixture.detectChanges();
    await TestBed.inject(AccountsService).refresh();
    await settle();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const claude = root.querySelector('[data-agent="claude"]')!;
    const names = [...claude.querySelectorAll('.ac-name strong')].map((n) => n.textContent?.trim());
    expect(names).toEqual(['Mặc định', 'Công việc', 'tg-gateway']);
    const use = vi.spyOn(TestBed.inject(AccountsService), 'use');
    const gatewayRow = [...claude.querySelectorAll('.ac-row')].find((r) => r.textContent?.includes('tg-gateway'))!;
    (gatewayRow.querySelector('.ac-use') as HTMLButtonElement).click();
    expect(use).toHaveBeenCalledWith('claude', 'c0ffee00c0ffee00c0ffee00c0ffee02');
  });
});

describe('AccountDialog', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useClass: MockBackend }] });
  });
  afterEach(() => TestBed.resetTestingModule());

  it('walks choose, paste and name, and saves the gateway config with its secrets apart', async () => {
    const fixture = TestBed.createComponent(AccountDialog);
    fixture.componentRef.setInput('agent', 'claude');
    fixture.componentRef.setInput('account', null);
    fixture.detectChanges();
    const dialog = fixture.componentInstance;
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.ac-prog .cur')?.textContent).toContain('Chọn cách');
    dialog.kind.set('gateway');
    await dialog.primary();
    expect(dialog.step()).toBe('connect');
    dialog.mode.set('paste');
    dialog.paste(MOCKUP);
    fixture.detectChanges();
    expect(root.querySelector('.ac-save')?.textContent?.trim()).toBe('Kiểm tra và tiếp');
    expect(root.querySelector('.ac-sum')?.textContent).toContain('2 vào Keychain');
    await dialog.primary();
    fixture.detectChanges();
    expect(dialog.step()).toBe('name');
    const name = root.querySelector('input[maxlength="40"]') as HTMLInputElement;
    expect(name.value).toBe('tg-gateway');
    const spy = vi.spyOn(TestBed.inject(AccountsService), 'save');
    (root.querySelector('.ac-save') as HTMLButtonElement).click();
    await settle();
    const [account, secrets] = spy.mock.calls[0];
    expect(account.kind).toBe('gateway');
    expect(account.items.map((i) => i.key)).toEqual(['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_CUSTOM_HEADERS', 'API_TIMEOUT_MS', 'model']);
    expect(account.items.find((i) => i.key === 'ANTHROPIC_AUTH_TOKEN')?.value).toBeNull();
    expect(JSON.stringify(account)).not.toContain('tgw_9f2c_e81a');
    expect(secrets).toEqual({ ANTHROPIC_AUTH_TOKEN: 'tgw_9f2c_e81a', ANTHROPIC_CUSTOM_HEADERS: 'CF-Access-Client-Id: 3a1.access\nCF-Access-Client-Secret: 77b' });
  });

  it('drops a plan account that never signed in when the dialog closes', async () => {
    const fixture = TestBed.createComponent(AccountDialog);
    fixture.componentRef.setInput('agent', 'codex');
    fixture.detectChanges();
    const dialog = fixture.componentInstance;
    const accounts = TestBed.inject(AccountsService);
    const remove = vi.spyOn(accounts, 'remove');
    await dialog.primary();
    expect(dialog.step()).toBe('connect');
    const saved = (await TestBed.inject(AgentBackend).listAccounts()).accounts.find((a) => a.agent === 'codex' && a.name === 'Tài khoản mới');
    expect(saved).toBeDefined();
    dialog.close();
    await settle();
    expect(remove).toHaveBeenCalledWith(saved!.id);
  });
});
