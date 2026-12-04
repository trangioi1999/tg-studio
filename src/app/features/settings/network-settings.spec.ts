import { vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AccountsService } from '../../services/agents/accounts.service';
import { NetworkSettings } from './network-settings';
import { ProxyList } from './proxies/proxy-list';
import { ProxyDialog } from './proxies/proxy-dialog';

const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };

describe('NetworkSettings', () => {
  let backend: MockBackend;
  beforeEach(() => {
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => TestBed.resetTestingModule());

  async function setup() {
    const fixture = TestBed.createComponent(NetworkSettings);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }
  const route = (el: HTMLElement, text: string) => [...el.querySelectorAll<HTMLButtonElement>('.nw-route')].find((b) => b.textContent?.includes(text))!;

  const way = (el: HTMLElement, i: number) => el.querySelectorAll<HTMLSelectElement>('.nw-way')[i];
  async function choose(fixture: { detectChanges(): void }, select: HTMLSelectElement, value: string) {
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
    fixture.detectChanges();
  }

  it('starts direct and lists gateways before proxies', async () => {
    const { el } = await setup();
    expect(el.querySelector('.nw-opt[aria-checked="true"]')?.textContent).toContain('Trực tiếp');
    expect([...el.querySelectorAll('.nw-route b')].map((b) => b.textContent)).toEqual(['tg-gateway', 'Office proxy', 'Home SOCKS']);
    expect(el.querySelector('.nw-tests b')?.textContent).toBe('Đường của từng agent');
    expect([...way(el, 0).options].map((o) => o.textContent)).toEqual(['Trực tiếp', 'tg-gateway', 'Office proxy', 'Home SOCKS']);
    expect([...way(el, 1).options].map((o) => o.textContent)).toEqual(['Trực tiếp', 'Office proxy', 'Home SOCKS']);
  });

  it('a proxy routes every agent and a gateway only Claude, never both, and the account stays', async () => {
    const { fixture, el } = await setup();
    const accounts = TestBed.inject(AccountsService);
    const before = accounts.active('claude');
    const use = vi.spyOn(backend, 'useProxy');
    route(el, 'Office proxy').click();
    await settle();
    fixture.detectChanges();
    expect(use).toHaveBeenLastCalledWith('office');
    expect(route(el, 'Office proxy').getAttribute('aria-checked')).toBe('true');
    expect([0, 1, 2, 3].map((i) => way(el, i).value)).toEqual(['proxy:office', 'proxy:office', 'proxy:office', 'proxy:office']);

    route(el, 'tg-gateway').click();
    await settle();
    fixture.detectChanges();
    expect(use).toHaveBeenLastCalledWith(null);
    expect(accounts.gateway()).toBe('c0ffee00c0ffee00c0ffee00c0ffee02');
    expect(accounts.active('claude')).toBe(before);
    expect(route(el, 'tg-gateway').getAttribute('aria-checked')).toBe('true');
    expect([0, 1, 2, 3].map((i) => way(el, i).value)).toEqual(['gateway:c0ffee00c0ffee00c0ffee00c0ffee02', '', '', '']);

    (el.querySelector('.nw-opt') as HTMLElement).click();
    await settle();
    fixture.detectChanges();
    expect(accounts.gateway()).toBeNull();
    expect(accounts.active('claude')).toBe(before);
    expect(el.querySelector('.nw-opt')?.getAttribute('aria-checked')).toBe('true');
  });

  it('each agent takes its own way', async () => {
    const { fixture, el } = await setup();
    const accounts = TestBed.inject(AccountsService);
    const one = vi.spyOn(backend, 'useProxyFor');
    await choose(fixture, way(el, 0), 'gateway:c0ffee00c0ffee00c0ffee00c0ffee02');
    await choose(fixture, way(el, 1), 'proxy:office');
    expect(accounts.gateway()).toBe('c0ffee00c0ffee00c0ffee00c0ffee02');
    expect(one).toHaveBeenLastCalledWith('codex', 'office');
    expect([0, 1, 2, 3].map((i) => way(el, i).value)).toEqual(['gateway:c0ffee00c0ffee00c0ffee00c0ffee02', 'proxy:office', '', '']);
    expect(el.querySelector('.nw-opt')?.getAttribute('aria-checked')).toBe('false');
    expect(el.querySelector('.nw-routes')?.textContent).toContain('đường khác nhau');

    await choose(fixture, way(el, 0), 'proxy:home');
    expect(accounts.gateway()).toBeNull();
    expect(one).toHaveBeenLastCalledWith('claude', 'home');
    await choose(fixture, way(el, 3), 'proxy:office');
    expect(el.querySelectorAll('.nw-test-res')[3].textContent).toContain('407');
  });
});

describe('ProxyList', () => {
  let backend: MockBackend;
  beforeEach(() => {
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => TestBed.resetTestingModule());

  it('shows gateways and proxies as cards with their state and address', async () => {
    const fixture = TestBed.createComponent(ProxyList);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const cards = [...el.querySelectorAll('.px-card')];
    expect(cards.map((c) => c.querySelector('.px-head b')?.textContent)).toEqual(['tg-gateway', 'Office proxy', 'Home SOCKS']);
    const office = cards[1];
    expect(office.querySelector('.st-status')?.getAttribute('data-state')).toBe('ok');
    expect(office.textContent).toContain('http://an@proxy.corp.local:3128');
    expect(office.textContent).toContain('mật khẩu trong Keychain');
    expect(cards[2].querySelector('.st-status')?.getAttribute('data-state')).toBe('untested');
    [...cards[2].querySelectorAll<HTMLButtonElement>('.btn')].find((b) => b.textContent?.trim() === 'Kiểm tra')!.click();
    await settle();
    fixture.detectChanges();
    expect(el.querySelectorAll('.px-card')[2].querySelector('.st-status')?.getAttribute('data-state')).toBe('fail');
  });

  it('adds an HTTP proxy through the dialog', async () => {
    const fixture = TestBed.createComponent(ProxyDialog);
    fixture.detectChanges();
    const dialog = fixture.componentInstance;
    dialog.kind.set('http');
    dialog.proxyUrl.set('http://p.example:8080');
    dialog.password.set('pw');
    await dialog.save();
    const list = await backend.listProxies();
    expect(list.at(-1)).toMatchObject({ name: 'p.example', url: 'http://p.example:8080', hasPassword: true, tested: null });
  });

  it('saves a gateway from the env table with its secrets in the Keychain', async () => {
    const fixture = TestBed.createComponent(ProxyDialog);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect([...el.querySelectorAll('.gw-head [role=tab]')].map((b) => b.textContent)).toEqual(['Gateway (env)', 'HTTP', 'SOCKS5']);
    const dialog = fixture.componentInstance;
    dialog.rows.set([
      { key: 'ANTHROPIC_BASE_URL', value: 'https://gw.acme.dev', target: 'env', secret: false },
      { key: 'ANTHROPIC_AUTH_TOKEN', value: 'tok_123', target: 'env', secret: true },
      { key: 'ANTHROPIC_DEFAULT_OPUS_MODEL', value: 'claude-opus-5-5', target: 'env', secret: false },
      { key: 'CLAUDE_CONFIG_DIR', value: '~/x', target: 'env', secret: false, skipped: 'config' },
    ]);
    fixture.detectChanges();
    expect([...el.querySelectorAll('.gw-tag')].map((s) => s.textContent)).toEqual(['URL gateway', '🔒 Keychain', 'Opus →', 'Bỏ qua · app đặt']);
    const spy = vi.spyOn(TestBed.inject(AccountsService), 'save');
    await dialog.save();
    const [account, secrets] = spy.mock.calls[0];
    expect(account).toMatchObject({ kind: 'gateway', name: 'gw', agent: 'claude' });
    expect(account.items.map((i) => i.key)).toEqual(['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_DEFAULT_OPUS_MODEL']);
    expect(JSON.stringify(account)).not.toContain('tok_123');
    expect(secrets).toEqual({ ANTHROPIC_AUTH_TOKEN: 'tok_123' });
  });
});
