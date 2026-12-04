import { Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { Account, AgentId } from '../core/protocol';
import { t } from '../i18n/translate';
import { ACCOUNT_AGENTS, AccountsService, DEFAULT_ACCOUNT, accountKey } from '../services/agents/accounts.service';
import { AGENT_META } from '../services/agents/agent-meta';
import { ProxiesService, Route } from '../services/app/proxies.service';
import { UiService } from '../services/app/ui.service';
import { AgentAvatar } from '../shared/ui/agent-avatar';
import { errorText } from '../shared/utils/errors';

const shortName = (a: AgentId) => AGENT_META[a].name.replace(/ (Code|CLI)$/, '');

/**
 * Quick switch (board `QuickSwitch`): the row at the bottom of the sidebar opens a popover to pick
 * the account each agent uses and each agent's way (Direct, a saved proxy, or a gateway for
 * Claude), as in Cài đặt › Mạng (`ProxiesService.useFor`). The board has one route for all.
 */
@Component({
  selector: 'tg-quick-switch',
  imports: [AgentAvatar],
  template: `
    @if (open()) {
      <div class="qs-pop" role="dialog" [attr.aria-label]="t('quick.title')" [style.left.px]="at().left" [style.bottom.px]="at().bottom">
        <span class="qs-lbl">{{ t('quick.accounts') }}</span>
        @for (agent of agents; track agent) {
          <div role="radiogroup" [attr.aria-label]="meta[agent].name">
            @for (a of accountsOf(agent); track a.id) {
              <button type="button" class="qs-row" role="radio" [attr.aria-checked]="accounts.active(agent) === a.id" (click)="use(agent, a.id)">
                <span class="qs-radio" aria-hidden="true"></span>
                <tg-agent-avatar [agent]="agent" [size]="16" />
                <span class="qs-text"><b class="ellipsis">{{ short(agent) }} · {{ a.name }}</b><small class="ellipsis">{{ sub(agent, a.id) }}</small></span>
              </button>
            }
          </div>
        }
        <span class="qs-lbl qs-sep">{{ t('quick.proxy') }}</span>
        @for (agent of wayAgents; track agent) {
          <label class="qs-way">
            <tg-agent-avatar [agent]="agent" [size]="16" />
            <span class="qs-way-name">{{ short(agent) }}</span>
            <select class="qs-select" [attr.aria-label]="t('network.wayFor', { agent: short(agent) })" (change)="routeFor(agent, $any($event.target).value)">
              <option value="" [selected]="!proxies.ways()[agent]">{{ t('quick.direct') }}</option>
              @for (r of proxies.choicesFor(agent); track r.kind + r.id) {
                <option [value]="r.kind + ':' + r.id" [selected]="proxies.ways()[agent]?.id === r.id">{{ routeName(r) }} · {{ routeSub(r) }}</option>
              }
            </select>
          </label>
        }
        @if (error(); as e) { <p class="error-text qs-err" role="alert">{{ e }}</p> }
        <div class="qs-links">
          <button type="button" class="link" (click)="go('accounts')">{{ t('quick.accountsLink') }}</button>
          <button type="button" class="link" (click)="go('proxies')">{{ t('quick.proxiesLink') }}</button>
        </div>
      </div>
    }
    <button type="button" class="qs-trigger" [attr.aria-expanded]="open()" aria-haspopup="dialog" [attr.aria-label]="t('quick.title') + ' · ' + summary()" (click)="toggle()">
      <span class="qs-who" aria-hidden="true">{{ who().initial }}</span>
      <span class="qs-text"><b class="ellipsis">{{ who().name }}</b><small class="ellipsis">{{ summary() }}</small></span>
      <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9l5-5 5 5M7 15l5 5 5-5"/></svg>
    </button>
  `,
})
export class QuickSwitch {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly agents = ACCOUNT_AGENTS;
  protected readonly wayAgents: AgentId[] = ['claude', 'codex', 'gemini', 'kiro'];
  protected readonly short = shortName;
  protected readonly accounts = inject(AccountsService);
  protected readonly proxies = inject(ProxiesService);
  private readonly ui = inject(UiService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly open = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Where the popover sits: fixed, so it can be wider than the sidebar (board: 330 px). */
  protected readonly at = signal({ left: 8, bottom: 72 });

  constructor() {
    void this.load();
  }

  /**
   * The board's "Gioi": the app has no profile, so the name is the signed-in Claude account's
   * email before the @ (then Codex's), else "Accounts & network".
   */
  protected readonly who = computed(() => {
    const info = this.accounts.info();
    const email = this.agents.map((a) => info[accountKey(a, this.accounts.active(a))]?.email).find(Boolean);
    const name = email ? email.split('@')[0] : t('quick.title');
    return { name, initial: name.charAt(0).toUpperCase() };
  });

  /**
   * "Personal · cc-gateway": Claude's account, then the way (a gateway keeps the account), or
   * "each agent its own way" when they differ.
   */
  protected readonly summary = computed(() => {
    const route = this.proxies.current();
    const account = this.accounts.label('claude', this.accounts.active('claude'));
    const way = this.proxies.mixed() ? t('quick.mixed') : route ? this.routeName(route) : t('quick.direct');
    return [account, way].filter(Boolean).join(' · ');
  });

  /** Gateways are routes (the Proxy group), not accounts. */
  protected accountsOf(agent: AgentId): Account[] {
    return this.accounts.of(agent).filter((a) => a.kind !== 'gateway');
  }

  protected sub(agent: AgentId, id: string): string {
    const info = this.accounts.info()[accountKey(agent, id)];
    if (!info) return id === DEFAULT_ACCOUNT ? t('quick.defaultSub') : '';
    return info.loggedIn ? info.plan ?? info.email ?? t('quick.signedIn') : t('quick.signedOut');
  }

  protected routeName(r: Route): string {
    return r.kind === 'gateway' ? r.account.name : r.entry.name;
  }

  /** `gateway · Claude`, or the proxy address (`http://` dropped, other schemes kept). */
  protected routeSub(r: Route): string {
    return r.kind === 'gateway' ? t('quick.gatewaySub') : r.entry.url.replace(/^https?:\/\//, '');
  }

  protected toggle(): void {
    const next = !this.open();
    this.open.set(next);
    this.error.set(null);
    if (next) {
      const r = this.host.nativeElement.getBoundingClientRect();
      this.at.set({ left: Math.max(8, r.left), bottom: Math.max(8, window.innerHeight - r.top + 8) });
      void this.load();
      for (const agent of this.agents) for (const a of this.accounts.of(agent)) void this.accounts.refreshInfo(agent, a.id);
    }
  }

  protected async use(agent: AgentId, id: string): Promise<void> {
    this.error.set(null);
    try { await this.accounts.use(agent, id); } catch (e) { this.error.set(errorText(e)); }
  }

  /** `value`: "" for direct, else `kind:id` of a route. */
  protected async routeFor(agent: AgentId, value: string): Promise<void> {
    this.error.set(null);
    const r = this.proxies.choicesFor(agent).find((x) => `${x.kind}:${x.id}` === value) ?? null;
    try { await this.proxies.useFor(agent, r); } catch (e) { this.error.set(errorText(e)); }
  }

  protected go(tab: 'accounts' | 'proxies'): void {
    this.open.set(false);
    this.ui.openSettings(tab);
    this.ui.closePeek();
  }

  private async load(): Promise<void> {
    try { await this.accounts.refresh(); await this.proxies.load(); } catch { /* The popover keeps the last values. */ }
  }

  @HostListener('document:keydown.escape')
  protected escape(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.host.nativeElement.querySelector<HTMLElement>('.qs-trigger')?.focus();
  }

  @HostListener('document:pointerdown', ['$event'])
  protected outside(e: PointerEvent): void {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }
}
