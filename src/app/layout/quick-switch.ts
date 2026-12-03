import { Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../core/backend';
import { Account, AgentId, ProxyMode, ProxySettings } from '../core/protocol';
import { t, type I18nKey } from '../i18n/translate';
import { ACCOUNT_AGENTS, AccountsService, DEFAULT_ACCOUNT, accountKey } from '../services/agents/accounts.service';
import { AGENT_META } from '../services/agents/agent-meta';
import { UiService } from '../services/app/ui.service';
import { AgentAvatar } from '../shared/ui/agent-avatar';
import { errorText } from '../shared/utils/errors';

const MODES: { id: ProxyMode; label: I18nKey }[] = [
  { id: 'off', label: 'network.off' },
  { id: 'system', label: 'network.system' },
  { id: 'manual', label: 'network.manual' },
];

/**
 * Quick switch (board `QuickSwitch`): the row at the bottom of the sidebar opens a popover
 * to pick the account each agent uses and the proxy, without going to Cài đặt.
 */
@Component({
  selector: 'tg-quick-switch',
  imports: [AgentAvatar],
  template: `
    @if (open()) {
      <div class="qs-pop" role="dialog" [attr.aria-label]="t('quick.title')">
        <span class="qs-lbl">{{ t('quick.accounts') }}</span>
        @for (agent of agents; track agent) {
          <div role="radiogroup" [attr.aria-label]="meta[agent].name">
            @for (a of accountsOf(agent); track a.id) {
              <button type="button" class="qs-row" role="radio" [attr.aria-checked]="accounts.active(agent) === a.id" (click)="use(agent, a.id)">
                <span class="qs-radio" aria-hidden="true"></span>
                <tg-agent-avatar [agent]="agent" [size]="16" />
                <span class="qs-text"><span class="ellipsis">{{ meta[agent].name }} · {{ a.name }}</span><small class="ellipsis">{{ sub(agent, a.id) }}</small></span>
              </button>
            }
          </div>
        }
        <span class="qs-lbl">{{ t('quick.proxy') }}</span>
        <div role="radiogroup" [attr.aria-label]="t('quick.proxy')">
          @for (m of modes; track m.id) {
            <button type="button" class="qs-row" role="radio" [attr.aria-checked]="proxy()?.mode === m.id" [disabled]="!proxy() || (m.id === 'manual' && !proxy()!.url)" (click)="setMode(m.id)">
              <span class="qs-radio" aria-hidden="true"></span>
              <span class="qs-text"><span>{{ t(m.label) }}</span>@if (m.id === 'manual' && proxy()?.url) { <small class="mono ellipsis">{{ proxy()!.url }}</small> }</span>
            </button>
          }
        </div>
        @if (error(); as e) { <p class="error-text qs-err" role="alert">{{ e }}</p> }
        <div class="qs-links">
          <button type="button" class="link" (click)="go('accounts')">{{ t('quick.accountsLink') }}</button>
          <button type="button" class="link" (click)="go('network')">{{ t('quick.networkLink') }}</button>
        </div>
      </div>
    }
    <button type="button" class="qs-trigger" [attr.aria-expanded]="open()" aria-haspopup="dialog" (click)="toggle()">
      <span class="qs-who" aria-hidden="true"><svg class="ic" viewBox="0 0 24 24"><path d="M12 5.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM5 20a7 7 0 0 1 14 0"/></svg></span>
      <span class="qs-text"><b class="ellipsis">{{ t('quick.title') }}</b><small class="ellipsis">{{ summary() }}</small></span>
      <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 10l4-4 4 4M8 14l4 4 4-4"/></svg>
    </button>
  `,
})
export class QuickSwitch {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly agents = ACCOUNT_AGENTS;
  protected readonly modes = MODES;
  protected readonly accounts = inject(AccountsService);
  private readonly backend = inject(AgentBackend);
  private readonly ui = inject(UiService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly open = signal(false);
  protected readonly proxy = signal<ProxySettings | null>(null);
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.accounts.ready();
    void this.loadProxy();
  }

  /** "Claude · Cá nhân · Không dùng proxy": the account of the first agent, then the proxy. */
  protected readonly summary = computed(() => {
    const parts = this.agents.filter((a) => this.accounts.active(a) !== DEFAULT_ACCOUNT)
      .map((a) => `${AGENT_META[a].name} · ${this.accounts.label(a, this.accounts.active(a))}`);
    const mode = this.proxy()?.mode ?? 'off';
    parts.push(mode === 'off' ? t('quick.direct') : t(MODES.find((m) => m.id === mode)!.label));
    return parts.join(' · ');
  });

  protected accountsOf(agent: AgentId): Account[] {
    return this.accounts.of(agent);
  }

  protected sub(agent: AgentId, id: string): string {
    const info = this.accounts.info()[accountKey(agent, id)];
    if (!info) return id === DEFAULT_ACCOUNT ? t('quick.defaultSub') : '';
    return info.loggedIn ? info.plan ?? info.email ?? t('quick.signedIn') : t('quick.signedOut');
  }

  protected toggle(): void {
    const next = !this.open();
    this.open.set(next);
    this.error.set(null);
    if (next) {
      void this.accounts.refresh();
      void this.loadProxy();
      for (const agent of this.agents) for (const a of this.accounts.of(agent)) void this.accounts.refreshInfo(agent, a.id);
    }
  }

  protected async use(agent: AgentId, id: string): Promise<void> {
    this.error.set(null);
    try { await this.accounts.use(agent, id); } catch (e) { this.error.set(errorText(e)); }
  }

  protected async setMode(mode: ProxyMode): Promise<void> {
    const cur = this.proxy();
    if (!cur || cur.mode === mode) return;
    this.error.set(null);
    try { this.proxy.set(await this.backend.saveProxy({ ...cur, mode })); } catch (e) { this.error.set(errorText(e)); }
  }

  protected go(tab: 'accounts' | 'network'): void {
    this.open.set(false);
    this.ui.openSettings(tab);
    this.ui.closePeek();
  }

  private async loadProxy(): Promise<void> {
    try { this.proxy.set(await this.backend.getProxy()); } catch { /* The popover keeps the last value. */ }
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
