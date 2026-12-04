import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Account, AgentId, ProxyEntry } from '../../../core/protocol';
import { I18nKey, t } from '../../../i18n/translate';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { ProxiesService, Route } from '../../../services/app/proxies.service';
import { UiService } from '../../../services/app/ui.service';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { errorText } from '../../../shared/utils/errors';
import { ProxyDialog } from './proxy-dialog';

type CardState = 'use' | 'ok' | 'fail' | 'untested';
interface Card { route: Route; name: string; logos: AgentId[]; state: CardState; type: string; address: string; usedBy: string; cta: string }

const STATE_LABEL: Record<CardState, I18nKey> = { use: 'accounts.inUseCap', ok: 'proxies.ready', fail: 'proxies.failed', untested: 'proxies.notTested' };

/** Cài đặt › Proxy (board `SettingsProxies`): gateways and network proxies, two cards a row. */
@Component({
  selector: 'tg-proxy-list',
  imports: [AgentAvatar, ProxyDialog],
  template: `
    <div class="ac-head">
      <p class="ac-lead">{{ t('proxies.leadBefore') }}<button type="button" class="link px-link" (click)="ui.openSettings('network')">{{ t('settings.tab.network') }}</button>{{ t('proxies.leadAfter') }}</p>
      <button type="button" class="btn primary" (click)="adding.set(true)">{{ t('proxies.add') }}</button>
    </div>
    <div class="px-grid">
      @for (c of cards(); track c.route.id) {
        <article class="px-card" [class.on]="c.state === 'use'">
          <div class="px-head">
            @for (a of c.logos; track a) { <tg-agent-avatar [agent]="a" [size]="22" /> }
            <b>{{ c.name }}</b>
            <span class="st-status" [attr.data-state]="c.state">{{ t(stateLabel[c.state]) }}</span>
          </div>
          <dl class="px-facts">
            <dt>{{ t('proxies.type') }}</dt><dd>{{ c.type }}</dd>
            <dt>{{ t('proxies.address') }}</dt><dd class="mono">{{ c.address }}</dd>
            <dt>{{ t('proxies.usedBy') }}</dt><dd class="mono px-ellipsis">{{ c.usedBy }}</dd>
          </dl>
          @if (proxies.tests()[c.route.id]; as r) {
            @if (!r.ok) { <p class="px-why" role="status">{{ why(r) }}</p> }
          }
          <div class="px-actions">
            <button type="button" class="btn" (click)="edit(c.route)">{{ c.cta }}</button>
            <button type="button" class="btn" [disabled]="testing() === c.route.id" (click)="test(c.route)">{{ testing() === c.route.id ? t('network.checking') : t('proxies.test') }}</button>
            <button type="button" class="btn px-remove" (click)="confirm.set(c.route)">{{ t('accounts.remove') }}</button>
          </div>
        </article>
      } @empty {
        <div class="st-box px-empty"><p>{{ t('proxies.empty') }}</p></div>
      }
    </div>
    @if (error(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }

    @if (confirm(); as r) {
      <div class="ac-backdrop" (click)="confirm.set(null)">
        <div class="ac-dialog ac-confirm" role="alertdialog" aria-modal="true" (click)="$event.stopPropagation()">
          <p>{{ t('proxies.removeConfirm', { name: nameOf(r) }) }}</p>
          <div class="ac-foot"><button type="button" class="btn" (click)="confirm.set(null)">{{ t('common.cancel') }}</button><button type="button" class="btn danger" (click)="remove(r)">{{ t('accounts.remove') }}</button></div>
        </div>
      </div>
    }
    @if (adding()) {
      <tg-proxy-dialog [entry]="null" (closed)="adding.set(false)" />
    }
    @if (editing(); as e) {
      <tg-proxy-dialog [entry]="e" (closed)="editing.set(null)" />
    }
    @if (gateway(); as g) {
      <tg-proxy-dialog [account]="g.account" (closed)="gateway.set(null); proxies.load()" />
    }
  `,
})
export class ProxyList implements OnInit {
  protected readonly t = t;
  protected readonly stateLabel = STATE_LABEL;
  protected readonly ui = inject(UiService);
  protected readonly proxies = inject(ProxiesService);
  protected readonly adding = signal(false);
  protected readonly editing = signal<ProxyEntry | null>(null);
  protected readonly gateway = signal<{ account: Account | null } | null>(null);
  protected readonly confirm = signal<Route | null>(null);
  protected readonly testing = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    try { await this.proxies.load(); } catch (e) { this.error.set(errorText(e)); }
    // A gateway keeps no check between sessions: read it once so the card says Ready or not.
    for (const r of this.proxies.routes()) if (r.kind === 'gateway' && !this.proxies.tests()[r.id]) void this.proxies.test(r);
  }

  protected readonly cards = computed<Card[]>(() => {
    const ways = this.proxies.ways();
    const users = (id: string) => (Object.keys(ways) as AgentId[]).filter((a) => ways[a]?.id === id);
    return this.proxies.routes().map((route) => {
      const using = users(route.id);
      const test = this.proxies.tests()[route.id];
      if (route.kind === 'gateway') {
        const a = route.account;
        const url = a.items.find((i) => i.key === 'ANTHROPIC_BASE_URL')?.value ?? '';
        const mapped = a.items.some((i) => /^ANTHROPIC_(DEFAULT_\w+_)?MODEL$/.test(i.key));
        const state: CardState = using.length ? 'use' : test ? (test.ok ? 'ok' : 'fail') : 'untested';
        return { route, name: a.name, logos: ['claude'], state, type: t('proxies.typeGateway', { n: a.items.length }), address: url,
          usedBy: mapped ? t('proxies.usedByClaudeMapped') : 'Claude', cta: t('proxies.editEnv') };
      }
      const e = route.entry;
      const socks = /^socks/i.test(e.url);
      const state: CardState = using.length ? 'use' : e.tested === null ? 'untested' : e.tested ? 'ok' : 'fail';
      const kind = socks ? t('proxies.typeSocks') : t('proxies.typeHttp');
      return { route, name: e.name, logos: ['claude', 'codex'], state, type: e.hasPassword ? `${kind} · ${t('proxies.passwordKept')}` : kind,
        address: withUser(e.url, e.username), usedBy: using.length && using.length < 4 ? using.map((a) => AGENT_META[a].name.replace(/ (Code|CLI)$/, '')).join(', ') : t('proxies.usedByAll'), cta: t('accounts.edit') };
    });
  });

  protected nameOf(r: Route): string { return r.kind === 'gateway' ? r.account.name : r.entry.name; }

  protected why(r: { status: number; error?: string }): string {
    if (r.error) return r.error;
    return r.status === 407 ? t('network.hint407') : r.status ? t('network.status', { status: r.status }) : t('network.noAnswer');
  }

  protected edit(r: Route): void {
    if (r.kind === 'gateway') this.gateway.set({ account: r.account });
    else this.editing.set(r.entry);
  }

  protected async test(r: Route): Promise<void> {
    this.testing.set(r.id);
    await this.proxies.test(r);
    this.testing.set(null);
  }

  protected async remove(r: Route): Promise<void> {
    this.confirm.set(null);
    this.error.set(null);
    try { await this.proxies.remove(r); } catch (e) { this.error.set(errorText(e)); }
  }
}

/** "http://gioi@proxy.corp.local:3128": the user name goes in the address, never the password. */
export function withUser(url: string, user: string): string {
  if (!user) return url;
  const at = url.indexOf('://');
  return at < 0 ? url : `${url.slice(0, at + 3)}${user}@${url.slice(at + 3)}`;
}
