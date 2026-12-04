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
 * Cài đặt › Mạng (board `SettingsNetwork`): Direct, or one route set up in Proxy for every agent
 * (a gateway takes Claude only). The right card sets each agent's own way (`ProxiesService.useFor`)
 * and checks it; the board has one way for all, the app lets each agent differ.
 */
@Component({
  selector: 'tg-network-settings',
  imports: [AgentAvatar],
  template: `
    <p class="ac-lead">{{ t('network.boardLeadBefore') }}<button type="button" class="link px-link" (click)="ui.openSettings('proxies')">{{ t('settings.tab.proxies') }}</button>{{ t('network.boardLeadAfter') }}</p>
    <div class="nw-grid">
      <div class="nw-col" role="radiogroup" [attr.aria-label]="t('network.connection')">
        <div class="nw-opt" role="radio" tabindex="0" [attr.aria-checked]="!current() && !mixed()" (click)="pick(null)" (keydown.enter)="pick(null)" (keydown.space)="$event.preventDefault(); pick(null)">
          <span class="nw-radio" aria-hidden="true"></span>
          <span class="nw-opt-text"><span class="nw-opt-title"><b>{{ t('network.direct') }}</b><span class="nw-tag">{{ t('network.default') }}</span></span><span>{{ t('network.directLead') }}</span></span>
        </div>
        <div class="nw-opt nw-via" [attr.aria-checked]="!!current() || mixed()">
          <div class="nw-via-head" role="radio" tabindex="0" [attr.aria-checked]="!!current() || mixed()" (click)="pickFirst()" (keydown.enter)="pickFirst()" (keydown.space)="$event.preventDefault(); pickFirst()">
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
            @if (mixed()) { <span class="nw-none">{{ t('network.mixed') }}</span> }
            <button type="button" class="link nw-manage" (click)="ui.openSettings('proxies')">{{ t('network.manage') }}</button>
          </div>
        </div>
        @if (error(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }
      </div>

      <div class="nw-col">
        <div class="nw-card nw-tests">
          <b>{{ t('network.perAgent') }}</b>
          <span class="nw-sub">{{ t('network.perAgentLead') }}</span>
          @for (a of agents; track a) {
            <div class="nw-test">
              <tg-agent-avatar [agent]="a" [size]="18" />
              <span class="nw-test-name">{{ short(a) }}</span>
              <select class="nw-way" [attr.aria-label]="t('network.wayFor', { agent: short(a) })" (change)="pickFor(a, $any($event.target).value)">
                <option value="" [selected]="!ways()[a]">{{ t('network.direct') }}</option>
                @for (r of proxies.choicesFor(a); track r.kind + r.id) {
                  <option [value]="r.kind + ':' + r.id" [selected]="ways()[a]?.id === r.id">{{ name(r) }}</option>
                }
              </select>
              <span class="mono nw-test-res" [attr.data-tone]="tone(a)" [attr.title]="hostFor(a)">{{ result(a) }}</span>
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
  protected readonly mixed = this.proxies.mixed;
  protected readonly ways = this.proxies.ways;

  protected readonly rows = computed(() => this.proxies.routes().map((route) => route.kind === 'gateway'
    ? { route, name: route.account.name, url: route.account.items.find((i) => i.key === 'ANTHROPIC_BASE_URL')?.value ?? '', kind: t('network.kindGateway') }
    : { route, name: route.entry.name, url: withUser(route.entry.url, route.entry.username), kind: /^socks/i.test(route.entry.url) ? t('network.kindSocks') : t('network.kindHttp') }));
  protected name(r: Route): string { return r.kind === 'gateway' ? r.account.name : r.entry.name; }

  async ngOnInit(): Promise<void> {
    try { await this.proxies.load(); } catch (e) { this.error.set(errorText(e)); }
    void this.check();
  }

  protected short(a: AgentId): string { return AGENT_META[a].name.replace(/ (Code|CLI)$/, ''); }

  protected hostFor(a: AgentId): string {
    const r = this.ways()[a];
    if (!r) return t('network.directHost');
    const url = r.kind === 'gateway' ? r.account.items.find((i) => i.key === 'ANTHROPIC_BASE_URL')?.value ?? '' : r.entry.url;
    try { return new URL(url).host; } catch { return url; }
  }

  protected result(a: AgentId): string {
    const r = this.results()[a];
    if (!r) return this.checking() ? '…' : '—';
    if (r.ok) return `✓ ${t('network.ms', { ms: r.ms })}`;
    return r.status ? `✕ ${r.status}` : `✕ ${t('network.noAnswerShort')}`;
  }

  protected tone(a: AgentId): 'ok' | 'fail' | 'muted' {
    const r = this.results()[a];
    return !r ? 'muted' : r.ok ? 'ok' : 'fail';
  }

  /** `value`: "" for direct, else `kind:id` of a route. */
  protected async pickFor(a: AgentId, value: string): Promise<void> {
    const route = this.proxies.choicesFor(a).find((r) => `${r.kind}:${r.id}` === value) ?? null;
    if ((this.ways()[a]?.id ?? null) === (route?.id ?? null)) return;
    this.error.set(null);
    try { await this.proxies.useFor(a, route); } catch (e) { this.error.set(errorText(e)); return; }
    await this.checkOne(a);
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

  /** One request per agent along its own way, no prompt and no tokens. */
  async check(): Promise<void> {
    this.checking.set(true);
    this.results.set({});
    await Promise.all(AGENTS.map((a) => this.checkOne(a)));
    this.checking.set(false);
  }

  private async checkOne(a: AgentId): Promise<void> {
    this.results.update((all) => ({ ...all, [a]: undefined }));
    let r: Check;
    try { r = await this.backend.testConnection(a); } catch (e) { r = { ok: false, status: 0, ms: 0, error: errorText(e) }; }
    this.results.update((all) => ({ ...all, [a]: r }));
  }
}
