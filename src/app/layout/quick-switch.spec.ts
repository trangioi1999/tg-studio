import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Account, AgentId } from '../core/protocol';
import { AccountsService } from '../services/agents/accounts.service';
import { ProxiesService, Route } from '../services/app/proxies.service';
import { UiService } from '../services/app/ui.service';
import { QuickSwitch } from './quick-switch';

const account = (id: string, name: string, kind: Account['kind'] = 'subscription'): Account => ({ id, name, kind } as Account);

function setup() {
  const gateway = account('gw', 'cc-gateway', 'gateway');
  const routes = signal<Route[]>([
    { kind: 'gateway', id: 'gw', account: gateway },
    { kind: 'proxy', id: 'office', entry: { id: 'office', name: 'Office proxy', url: 'http://proxy.corp.local:3128', username: '', noProxy: '', hasPassword: false, tested: null } },
  ]);
  const current = signal<Route | null>(null);
  const proxies = { routes, current, load: vi.fn().mockResolvedValue(undefined), use: vi.fn().mockResolvedValue(undefined) };
  const active: Record<string, string> = { claude: 'default', codex: 'default' };
  const accounts = {
    info: signal({ 'default:claude': { loggedIn: true, email: 'gioi@example.com', plan: 'Max 20x', method: null } }),
    active: (a: AgentId) => active[a],
    of: (a: AgentId) => (a === 'claude' ? [account('default', 'Personal'), gateway] : [account('default', 'Personal')]),
    label: () => 'Personal',
    refresh: vi.fn().mockResolvedValue(undefined),
    refreshInfo: vi.fn().mockResolvedValue(undefined),
    use: vi.fn().mockResolvedValue(undefined),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: AccountsService, useValue: accounts },
      { provide: ProxiesService, useValue: proxies },
      { provide: UiService, useValue: { openSettings: vi.fn(), closePeek: vi.fn() } },
    ],
  });
  const fixture = TestBed.createComponent(QuickSwitch);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, proxies, accounts };
}

describe('QuickSwitch', () => {
  it('keeps the account in the summary when Claude goes through a gateway', () => {
    const { fixture, root, proxies } = setup();
    proxies.current.set(proxies.routes()[0]);
    fixture.detectChanges();
    expect(root.querySelector('.qs-trigger small')!.textContent).toBe('Personal · cc-gateway');
  });

  it('names the row after the signed-in account and the route', () => {
    const { root } = setup();
    const trigger = root.querySelector('.qs-trigger')!;
    expect(trigger.querySelector('.qs-who')!.textContent).toBe('G');
    expect(trigger.querySelector('b')!.textContent).toBe('gioi');
    expect(trigger.querySelector('small')!.textContent).toBe('Personal · Kết nối thẳng');
  });

  it('lists accounts without gateways, and gateways with proxies as one radio group', () => {
    const { fixture, root, proxies } = setup();
    root.querySelector<HTMLButtonElement>('.qs-trigger')!.click();
    fixture.detectChanges();
    const groups = root.querySelectorAll('[role=radiogroup]');
    expect([...groups[0].querySelectorAll('b')].map((b) => b.textContent)).toEqual(['Claude · Personal']);
    const proxyRows = [...groups[2].querySelectorAll<HTMLButtonElement>('.qs-row')];
    expect(proxyRows.map((r) => r.querySelector('small')!.textContent)).toEqual(['không qua proxy', 'gateway · Claude', 'proxy.corp.local:3128']);
    expect(proxyRows[0].getAttribute('aria-checked')).toBe('true');
    proxyRows[1].click();
    expect(proxies.use).toHaveBeenCalledWith(expect.objectContaining({ kind: 'gateway', id: 'gw' }));
  });
});
