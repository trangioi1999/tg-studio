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

  it('saves a pasted gateway config with its secrets apart', async () => {
    const fixture = TestBed.createComponent(AccountDialog);
    fixture.componentRef.setInput('agent', 'claude');
    fixture.componentRef.setInput('account', null);
    fixture.detectChanges();
    const dialog = fixture.componentInstance;
    dialog.kind.set('gateway');
    dialog.mode.set('paste');
    dialog.paste(MOCKUP);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const name = root.querySelector('input[maxlength="40"]') as HTMLInputElement;
    name.value = 'tg-gateway';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const save = root.querySelector('.ac-save') as HTMLButtonElement;
    expect(save.textContent?.trim()).toBe('Lưu 7 mục');
    expect(root.querySelector('.ac-sum')?.textContent).toContain('2 vào Keychain');
    const spy = vi.spyOn(TestBed.inject(AccountsService), 'save');
    save.click();
    await settle();
    const [account, secrets] = spy.mock.calls[0];
    expect(account.kind).toBe('gateway');
    expect(account.items.map((i) => i.key)).toEqual(['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_CUSTOM_HEADERS', 'API_TIMEOUT_MS', 'model']);
    expect(account.items.find((i) => i.key === 'ANTHROPIC_AUTH_TOKEN')?.value).toBeNull();
    expect(JSON.stringify(account)).not.toContain('tgw_9f2c_e81a');
    expect(secrets).toEqual({ ANTHROPIC_AUTH_TOKEN: 'tgw_9f2c_e81a', ANTHROPIC_CUSTOM_HEADERS: 'CF-Access-Client-Id: 3a1.access\nCF-Access-Client-Secret: 77b' });
  });
});
