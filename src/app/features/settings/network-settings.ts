import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AgentId } from '../../core/protocol';
import { t } from '../../i18n/translate';
import { AGENT_META } from '../../services/agents/agent-meta';
import { ProxiesService, Route } from '../../services/app/proxies.service';
import { UiService } from '../../services/app/ui.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { errorText } from '../../shared/utils/errors';
import { withUser } from './proxies/proxy-list';

const AGENTS: AgentId[] = ['claude', 'codex', 'gemini', 'kiro'];

interface Check { ok: boolean; status: number; ms: number; error?: string }

/**
 * Cài đặt › Mạng (board `SettingsNetwork`): Direct, or one route set up in Proxy. A gateway
 * changes Claude only; an HTTP/SOCKS proxy applies to every agent and MCP server.
 */
@Component({
  selector: 'tg-network-settings',
  imports: [AgentAvatar],
  template: `
    <p class="ac-lead">{{ t('network.boardLeadBefore') }}<button type="button" class="link px-link" (click)="ui.openSettings('proxies')">{{ t('settings.tab.proxies') }}</button>{{ t('network.boardLeadAfter') }}</p>
    <div class="nw-grid">
      <div class="nw-col" role="radiogroup" [attr.aria-label]="t('network.connection')">
        <div class="nw-opt" role="radio" tabindex="0" [attr.aria-checked]="!current()" (click)="pick(null)" (keydown.enter)="pick(null)" (keydown.space)="$event.preventDefault(); pick(null)">
          <span class="nw-radio" aria-hidden="true"></span>
          <span class="nw-opt-text"><span class="nw-opt-title"><b>{{ t('network.direct') }}</b><span class="nw-tag">{{ t('network.default') }}</span></span><span>{{ t('network.directLead') }}</span></span>
        </div>
        <div class="nw-opt nw-via" [attr.aria-checked]="!!current()">
          <div class="nw-via-head" role="radio" tabindex="0" [attr.aria-checked]="!!current()" (click)="pickFirst()" (keydown.enter)="pickFirst()" (keydown.space)="$event.preventDefault(); pickFirst()">
            <span class="nw-radio" aria-hidden="true"></span>
            <span class="nw-opt-text"><b>{{ t('network.via') }}</b><span>{{ t('network.viaLead') }}</span></span>
          </div>
          <div class="nw-routes">
            @for (r of rows(); track r.route.id) {
              <button type="button" class="nw-route" role="radio" [attr.aria-checked]="current()?.id === r.route.id" (click)="pick(r.route)">
                <span class="nw-radio sm" aria-hidden="true"></span>
                <span class="nw-route-text"><b>{{ r.name }}</b><span class="mono">{{ r.url }}</span></span>
                <span class="nw-kind">{{ r.kind }}</span>
              </button>
            } @empty {
              <span class="nw-none">{{ t('network.noRoutes') }}</span>
            }
            <button type="button" class="link nw-manage" (click)="ui.openSettings('proxies')">{{ t('network.manage') }}</button>
          </div>
        </div>
        @if (error(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }
      </div>

      <div class="nw-col">
        <div class="nw-card nw-tests">
          <b>{{ current() ? t('network.testThrough', { name: currentName() }) : t('network.testDirect') }}</b>
          @for (a of agents; track a) {
            <div class="nw-test">
              <tg-agent-avatar [agent]="a" [size]="18" />
              <span class="nw-test-name"><span>{{ short(a) }}</span> <span class="mono">{{ hostFor(a) }}</span></span>
              <span class="mono nw-test-res" [attr.data-tone]="tone(a)">{{ result(a) }}</span>
            </div>
          }
          <button type="button" class="btn" [disabled]="checking()" (click)="check()">{{ checking() ? t('network.checking') : t('network.testAgain') }}</button>
        </div>
        <div class="nw-card nw-applies">
          <b>{{ t('network.appliesTo') }}</b>
          <span>{{ t('network.appliesLead') }}</span>
          <span>{{ t('network.quickHint') }}</span>
        </div>
      </div>
    </div>
  `,
})
export class NetworkSettings implements OnInit {
  protected readonly t = t;
  protected readonly agents = AGENTS;
  protected readonly ui = inject(UiService);
  protected readonly proxies = inject(ProxiesService);
  private readonly backend = inject(AgentBackend);
  protected readonly checking = signal(false);
  protected readonly results = signal<Partial<Record<AgentId, Check>>>({});
  protected readonly error = signal<string | null>(null);
  protected readonly current = this.proxies.current;

  protected readonly rows = computed(() => this.proxies.routes().map((route) => route.kind === 'gateway'
    ? { route, name: route.account.name, url: route.account.items.find((i) => i.key === 'ANTHROPIC_BASE_URL')?.value ?? '', kind: t('network.kindGateway') }
    : { route, name: route.entry.name, url: withUser(route.entry.url, route.entry.username), kind: /^socks/i.test(route.entry.url) ? t('network.kindSocks') : t('network.kindHttp') }));
  protected readonly currentName = computed(() => {
    const c = this.current();
    return !c ? '' : c.kind === 'gateway' ? c.account.name : c.entry.name;
  });

  async ngOnInit(): Promise<void> {
    try { await this.proxies.load(); } catch (e) { this.error.set(errorText(e)); }
    void this.check();
  }

  protected short(a: AgentId): string { return AGENT_META[a].name.replace(/ (Code|CLI)$/, ''); }

  /** Whether this agent's requests go through the route in use. */
  private routed(a: AgentId): boolean {
    const c = this.current();
    return !!c && (c.kind === 'proxy' || a === 'claude');
  }

  protected hostFor(a: AgentId): string {
    const c = this.current();
    if (!c || !this.routed(a)) return t('network.directHost');
    const url = c.kind === 'gateway' ? c.account.items.find((i) => i.key === 'ANTHROPIC_BASE_URL')?.value ?? '' : c.entry.url;
    try { return new URL(url).host; } catch { return url; }
  }

  protected result(a: AgentId): string {
    if (this.current() && !this.routed(a)) return t('network.notRouted');
    const r = this.results()[a];
    if (!r) return this.checking() ? '…' : '—';
    if (r.ok) return `✓ ${t('network.ms', { ms: r.ms })}`;
    return r.status ? `✕ ${r.status}` : `✕ ${t('network.noAnswerShort')}`;
  }

  protected tone(a: AgentId): 'ok' | 'fail' | 'muted' {
    if (this.current() && !this.routed(a)) return 'muted';
    const r = this.results()[a];
    return !r ? 'muted' : r.ok ? 'ok' : 'fail';
  }

  protected async pick(route: Route | null): Promise<void> {
    if ((this.current()?.id ?? null) === (route?.id ?? null)) return;
    this.error.set(null);
    try { await this.proxies.use(route); } catch (e) { this.error.set(errorText(e)); return; }
    await this.check();
  }

  protected pickFirst(): void {
    if (this.current()) return;
    const first = this.proxies.routes()[0];
    if (first) void this.pick(first);
    else this.ui.openSettings('proxies');
  }

  /** One request per routed agent, no prompt and no tokens. */
  async check(): Promise<void> {
    this.checking.set(true);
    this.results.set({});
    await Promise.all(AGENTS.filter((a) => !this.current() || this.routed(a)).map(async (a) => {
      let r: Check;
      try { r = await this.backend.testConnection(a); } catch (e) { r = { ok: false, status: 0, ms: 0, error: errorText(e) }; }
      this.results.update((all) => ({ ...all, [a]: r }));
    }));
    this.checking.set(false);
  }
}
