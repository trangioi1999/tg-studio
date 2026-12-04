import { Injectable, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { Account, ConnTest, ProxyEntry, ProxySettings } from '../../core/protocol';
import { AccountsService } from '../agents/accounts.service';
import { errorText } from '../../shared/utils/errors';

/** What the Proxy and Mạng tabs show as one choice: a Claude gateway account or a saved proxy. */
export type Route = { kind: 'gateway'; id: string; account: Account } | { kind: 'proxy'; id: string; entry: ProxyEntry };

/**
 * Saved routes and the one in use (boards `SettingsProxies`, `SettingsNetwork`): where requests
 * go instead of straight to the provider. A gateway takes Claude's requests (its URL, token and
 * models go on top of whichever Claude account is chosen, `AccountsState.gateway`); an HTTP/SOCKS
 * proxy takes every agent's. One radio group: picking one clears the other. Accounts stay as they are.
 */
@Injectable({ providedIn: 'root' })
export class ProxiesService {
  private readonly backend = inject(AgentBackend);
  private readonly accounts = inject(AccountsService);
  readonly list = signal<ProxyEntry[]>([]);
  readonly settings = signal<ProxySettings | null>(null);
  /** Checks of this session, by route id. */
  readonly tests = signal<Record<string, ConnTest | { ok: false; status: 0; ms: 0; error: string }>>({});

  readonly gateways = computed(() => this.accounts.of('claude').filter((a) => a.kind === 'gateway'));
  readonly routes = computed<Route[]>(() => [
    ...this.gateways().map((account) => ({ kind: 'gateway' as const, id: account.id, account })),
    ...this.list().map((entry) => ({ kind: 'proxy' as const, id: entry.id, entry })),
  ]);
  /** The route in use; null when agents go direct. */
  readonly current = computed<Route | null>(() => {
    const gw = this.accounts.gateway();
    const viaGateway = this.routes().find((r) => r.kind === 'gateway' && r.id === gw);
    if (viaGateway) return viaGateway;
    const s = this.settings();
    if (s?.mode !== 'manual' || !s.active) return null;
    return this.routes().find((r) => r.kind === 'proxy' && r.id === s.active) ?? null;
  });

  async load(): Promise<void> {
    await this.accounts.ready();
    const [list, settings] = await Promise.all([this.backend.listProxies(), this.backend.getProxy()]);
    this.list.set(list);
    this.settings.set(settings);
  }

  async save(entry: ProxyEntry, password?: string): Promise<void> {
    this.list.set(await this.backend.saveProxyEntry(entry, password));
    this.settings.set(await this.backend.getProxy());
  }

  async remove(route: Route): Promise<void> {
    if (route.kind === 'gateway') await this.accounts.remove(route.id);
    else {
      this.list.set(await this.backend.deleteProxyEntry(route.id));
      this.settings.set(await this.backend.getProxy());
    }
  }

  /** Picks a route, or direct with null; a gateway and a proxy never apply together. Accounts stay. */
  async use(route: Route | null): Promise<void> {
    const proxy = route?.kind === 'proxy' ? route.id : null;
    const gateway = route?.kind === 'gateway' ? route.id : null;
    const s = this.settings();
    if (proxy || (s?.mode === 'manual' && s.active)) this.settings.set(await this.backend.useProxy(proxy));
    if (gateway !== this.accounts.gateway()) await this.accounts.useGateway(gateway);
  }

  async test(route: Route): Promise<void> {
    try {
      const r = route.kind === 'gateway' ? await this.backend.testConnection('claude', route.id) : await this.backend.testProxyEntry(route.id);
      this.tests.update((all) => ({ ...all, [route.id]: r }));
      if (route.kind === 'proxy') this.list.update((l) => l.map((e) => (e.id === route.id ? { ...e, tested: r.ok } : e)));
    } catch (e) {
      this.tests.update((all) => ({ ...all, [route.id]: { ok: false, status: 0, ms: 0, error: errorText(e) } }));
    }
  }
}
