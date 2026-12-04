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

  const open = async () => {
    const fixture = TestBed.createComponent(AccountsPanel);
    fixture.detectChanges();
    await TestBed.inject(AccountsService).refresh();
    await settle();
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  };
  const names = (root: HTMLElement, agent: string) => [...root.querySelectorAll(`.ac-card[data-agent="${agent}"] .ac-card-name b`)].map((n) => n.textContent?.trim());

  it('shows one card per login, filters by agent and switches on "Dùng cho"', async () => {
    const { fixture, root } = await open();
    expect(names(root, 'claude')).toEqual(['Mặc định', 'Công việc']); // the gateway is in Proxy
    expect(root.querySelectorAll('.ac-card[data-agent="gemini"]').length).toBe(1);
    const chips = [...root.querySelectorAll<HTMLButtonElement>('.ac-filter')];
    expect(chips[0].textContent).toContain('Tất cả');
    expect(chips[0].querySelector('span')?.textContent).toBe(String(root.querySelectorAll('.ac-card').length));
    chips.find((c) => c.textContent?.includes('Codex'))!.click();
    fixture.detectChanges();
    expect([...root.querySelectorAll('.ac-card')].every((c) => c.getAttribute('data-agent') === 'codex')).toBe(true);
    const use = vi.spyOn(TestBed.inject(AccountsService), 'use');
    const ready = [...root.querySelectorAll('.ac-card')].find((c) => c.querySelector('.st-status')?.getAttribute('data-state') === 'ready')!;
    (ready.querySelector('.ac-actions .btn.primary') as HTMLButtonElement).click();
    expect(use).toHaveBeenCalledWith('codex', expect.any(String));
  });

  it('marks the account in use and signs a plan login out', async () => {
    const { fixture, root } = await open();
    const card = root.querySelector('.ac-card.on[data-agent="claude"]')!;
    expect(root.querySelectorAll('.ac-card.on[data-agent="claude"]').length).toBe(1);
    expect(card.querySelector('.st-status')?.textContent?.trim()).toBe('Đang dùng');
    const out = [...card.querySelectorAll<HTMLButtonElement>('.ac-actions .btn')].find((b) => b.textContent?.trim() === 'Đăng xuất')!;
    out.click();
    await settle(); await settle();
    fixture.detectChanges();
    const after = [...root.querySelectorAll('.ac-card[data-agent="claude"]')].find((c) => c.querySelector('.ac-card-name b')?.textContent === card.querySelector('.ac-card-name b')?.textContent)!;
    expect(after.querySelector('.st-status')?.getAttribute('data-state')).toBe('out');
    expect(after.querySelector('.ac-w-note')?.textContent).toContain('Đăng nhập để xem hạn mức');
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
    expect(root.querySelector('.ac-steplbl')?.textContent).toContain('Bước 1/3');
    expect([...root.querySelectorAll('.ac-opt b')].map((b) => b.textContent)).toEqual(['Gói Claude', 'ChatGPT cho Codex', 'API key']);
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
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.ac-steptitle')?.textContent).toBe('Đăng nhập ChatGPT');
    expect(root.querySelector('.ac-term')?.textContent).toContain('$ codex login');
    expect((root.querySelector('.ac-save') as HTMLButtonElement).disabled).toBe(true);
    const saved = (await TestBed.inject(AgentBackend).listAccounts()).accounts.find((a) => a.agent === 'codex' && a.name === 'Tài khoản mới');
    expect(saved).toBeDefined();
    dialog.close();
    await settle();
    expect(remove).toHaveBeenCalledWith(saved!.id);
  });
  it('picks where the sign-in opens, and Codex signs in with a device code outside the default browser', async () => {
    const fixture = TestBed.createComponent(AccountDialog);
    fixture.componentRef.setInput('agent', 'codex');
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const dialog = fixture.componentInstance;
    const root: HTMLElement = fixture.nativeElement;
    const modes = () => [...root.querySelectorAll<HTMLButtonElement>('.ac-browser .st-seg button')];
    expect(modes().map((b) => b.textContent?.trim())).toEqual(['Hồ sơ riêng', 'Ẩn danh', 'Trình duyệt mặc định']);
    expect(modes()[0].getAttribute('aria-pressed')).toBe('true');
    expect([...root.querySelectorAll('.ac-browser-pick option')].map((o) => o.textContent)).toEqual(['Google Chrome', 'Firefox']);
    expect(root.querySelector('.ac-browser-hint')?.textContent).toContain('mã thiết bị');
    await dialog.primary();
    fixture.detectChanges();
    expect(root.querySelector('.ac-term')?.textContent).toContain('$ codex login --device-auth');
    await new Promise((r) => setTimeout(r, 350));
    fixture.detectChanges();
    expect(root.querySelector('.ac-code')?.textContent).toBe('MOCK-1234');
    const set = vi.spyOn(TestBed.inject(AgentBackend), 'setLoginBrowser');
    modes()[2].click();
    await settle();
    fixture.detectChanges();
    expect(set).toHaveBeenCalledWith({ mode: 'default', browser: 'chrome' });
    expect(root.querySelector('.ac-term > .mono')?.textContent).toBe('$ codex login');
    expect(root.querySelector('.ac-code')).toBeNull();
    dialog.close();
  });
});
