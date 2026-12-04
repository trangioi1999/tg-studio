import { Injectable, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { Account, AgentId, ConnTest, ProxyEntry, ProxySettings } from '../../core/protocol';
import { AccountsService } from '../agents/accounts.service';
import { errorText } from '../../shared/utils/errors';

const AGENTS: AgentId[] = ['claude', 'codex', 'gemini', 'kiro'];

/** What the Proxy and Mạng tabs show as one choice: a Claude gateway account or a saved proxy. */
export type Route = { kind: 'gateway'; id: string; account: Account } | { kind: 'proxy'; id: string; entry: ProxyEntry };

/**
 * Saved routes and the one in use (boards `SettingsProxies`, `SettingsNetwork`): where requests
 * go instead of straight to the provider. A gateway takes Claude's requests (its URL, token and
 * models go on top of whichever Claude account is chosen, `AccountsState.gateway`); an HTTP/SOCKS
 * proxy takes the requests of the agents routed through it. Each agent has its own way (`routeOf`,
 * `useFor`); `use` sets one way for all of them. Accounts stay as they are.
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
  /** The way one agent's requests go; null when it goes direct. A gateway is Claude's only. */
  routeOf(agent: AgentId): Route | null {
    if (agent === 'claude') {
      const gw = this.accounts.gateway();
      const viaGateway = this.routes().find((r) => r.kind === 'gateway' && r.id === gw);
      if (viaGateway) return viaGateway;
    }
    const s = this.settings();
    const id = s?.mode === 'manual' ? s.routes?.[agent] ?? (s.routes ? null : s.agents.includes(agent) ? s.active : null) : null;
    return id ? this.routes().find((r) => r.kind === 'proxy' && r.id === id) ?? null : null;
  }

  /** Each agent's way, read through the signals so a computed follows it. */
  readonly ways = computed(() => Object.fromEntries(AGENTS.map((a) => [a, this.routeOf(a)])) as Record<AgentId, Route | null>);

  /**
   * The one way every agent takes, as the radio group shows it: a proxy for all, a gateway for
   * Claude with the others direct, or null for direct. `mixed` when agents differ.
   */
  readonly mixed = computed(() => {
    const w = this.ways();
    const claude = w.claude;
    if (claude?.kind === 'gateway') return AGENTS.some((a) => a !== 'claude' && w[a]);
    return AGENTS.some((a) => w[a]?.id !== claude?.id);
  });
  readonly current = computed<Route | null>(() => (this.mixed() ? null : this.ways().claude));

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

  /** One way for every agent, or direct with null. A gateway takes Claude; the others go direct. */
  async use(route: Route | null): Promise<void> {
    const proxy = route?.kind === 'proxy' ? route.id : null;
    const gateway = route?.kind === 'gateway' ? route.id : null;
    if (proxy || this.settings()?.mode === 'manual') this.settings.set(await this.backend.useProxy(proxy));
    if (gateway !== this.accounts.gateway()) await this.accounts.useGateway(gateway);
  }

  /** One agent's way; the others keep theirs. Claude takes a gateway or a proxy, never both. */
  async useFor(agent: AgentId, route: Route | null): Promise<void> {
    if (route?.kind === 'gateway' && agent !== 'claude') return;
    const proxy = route?.kind === 'proxy' ? route.id : null;
    const s = this.settings();
    if (proxy || (s?.mode === 'manual' && this.routeOf(agent)?.kind === 'proxy')) this.settings.set(await this.backend.useProxyFor(agent, proxy));
    if (agent === 'claude') {
      const gateway = route?.kind === 'gateway' ? route.id : null;
      if (gateway !== this.accounts.gateway()) await this.accounts.useGateway(gateway);
    }
  }

  /** The ways one agent can take: every saved proxy, and the gateways for Claude. */
  choicesFor(agent: AgentId): Route[] {
    return this.routes().filter((r) => r.kind === 'proxy' || agent === 'claude');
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
