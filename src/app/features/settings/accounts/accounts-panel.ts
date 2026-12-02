import { Component, inject, signal } from '@angular/core';
import { AgentBackend } from '../../../core/backend';
import { Account, AgentId, LimitWindow } from '../../../core/protocol';
import { I18nKey, t } from '../../../i18n/translate';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { AccountsService, DEFAULT_ACCOUNT, accountKey } from '../../../services/agents/accounts.service';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { errorText } from '../../../shared/utils/errors';
import { AccountDialog } from './account-dialog';

/** The agents that can have several accounts in this version. */
export const ACCOUNT_AGENTS: AgentId[] = ['claude', 'codex'];
const WINDOWS = ['five_hour', 'seven_day', 'monthly'];

/** Cài đặt › Tài khoản: each agent's accounts, the one in use, sign-in and gateways. */
@Component({
  selector: 'tg-accounts-panel',
  imports: [AgentAvatar, AccountDialog],
  template: `
    <div class="ac-wrap">
      <p class="dim ac-lead">{{ t('accounts.lead') }}</p>
      @for (agent of agents; track agent) {
        <section class="ac-group" [attr.data-agent]="agent">
          <header class="ac-head">
            <tg-agent-avatar [agent]="agent" [size]="20" /><strong>{{ meta[agent].name }}</strong>
            <span class="dim">{{ t('accounts.count', { n: accounts.of(agent).length }) }}</span>
          </header>
          @if (agent === 'claude' && defaultGateway(); as url) {
            <p class="ac-warn"><span class="ac-dot" aria-hidden="true"></span>{{ t('accounts.defaultGateway', { url }) }}</p>
          }
          @for (a of accounts.of(agent); track a.id) {
            <div class="ac-row" [class.on]="accounts.active(agent) === a.id">
              <span class="ac-ini" [class.gw]="a.kind === 'gateway'" aria-hidden="true">{{ initial(a) }}</span>
              <div class="ac-name">
                <div><strong>{{ a.name }}</strong>
                  @if (accounts.active(agent) === a.id) { <span class="tag ok">{{ t('accounts.inUse') }}</span> }
                  @if (a.kind !== 'subscription') { <span class="tag">{{ t(kindKey(a)) }}</span> }
                </div>
                <div class="dim ac-sub">{{ subtitle(a) }}</div>
              </div>
              <div class="ac-meters">
                @if (a.kind === 'gateway') {
                  <span class="ac-url mono ellipsis">{{ itemValue(a, 'ANTHROPIC_BASE_URL') }}</span>
                } @else {
                  @for (w of windows(a); track w.id) {
                    <div class="ac-m" [attr.data-level]="w.utilization >= 0.7 ? 'high' : 'ok'">
                      <span>{{ windowLabel(w.id) }}</span><i><b [style.width.%]="pct(w)"></b></i><span class="mono">{{ pct(w) }}%</span>
                    </div>
                  }
                }
              </div>
              <div class="ac-actions">
                @if (accounts.active(agent) !== a.id) { <button type="button" class="btn sm ac-use" (click)="use(agent, a.id)">{{ t('accounts.use') }}</button> }
                @if (a.id !== DEFAULT) {
                  <div class="pop-anchor">
                    <button type="button" class="btn ghost sm" [attr.aria-label]="t('accounts.more', { name: a.name })" aria-haspopup="true" [attr.aria-expanded]="menu() === a.id" (click)="menu.set(menu() === a.id ? null : a.id)">⋯</button>
                    @if (menu() === a.id) {
                      <div class="pop ac-menu" role="menu">
                        <button role="menuitem" class="opt" (click)="edit(agent, a)">{{ t('accounts.edit') }}</button>
                        @if (a.kind === 'subscription') { <button role="menuitem" class="opt" (click)="relogin(agent, a)">{{ t('accounts.login') }}</button> }
                        <button role="menuitem" class="opt danger" (click)="confirmRemove.set(a); menu.set(null)">{{ t('accounts.remove') }}</button>
                      </div>
                    }
                  </div>
                }
              </div>
              @if (agent === 'claude' && a.kind === 'subscription' && a.id !== DEFAULT) {
                <div class="ac-via" [class.off]="!a.viaGateway?.enabled">
                  <button type="button" role="switch" class="ac-switch" [attr.aria-checked]="!!a.viaGateway?.enabled" [attr.aria-label]="t('accounts.via')" (click)="toggleVia(a)"></button>
                  <span>{{ t('accounts.via') }}</span>
                  @if (a.viaGateway?.enabled) {
                    <span class="mono ellipsis ac-url">{{ a.viaGateway?.url }}</span>
                    <button type="button" class="btn ghost sm" (click)="test(agent, a)">{{ t('accounts.test') }}</button>
                    @if (tests()[a.id]; as r) { <span class="ac-res" [class.bad]="!r.ok">{{ r.text }}</span> }
                  } @else {
                    <span class="dim">{{ t('accounts.viaOff') }}</span>
                  }
                </div>
              }
            </div>
          }
          <button type="button" class="ac-add" (click)="add(agent)">+ {{ t('accounts.add', { agent: meta[agent].name }) }}</button>
        </section>
      }
      @for (agent of defaultOnly; track agent) {
        <p class="dim ac-only"><tg-agent-avatar [agent]="agent" [size]="16" /> {{ t('accounts.onlyDefault', { agent: meta[agent].name }) }}</p>
      }
      @if (error(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }
    </div>

    @if (confirmRemove(); as a) {
      <div class="ac-backdrop" (click)="confirmRemove.set(null)">
        <div class="ac-dialog ac-confirm" role="alertdialog" aria-modal="true" (click)="$event.stopPropagation()">
          <p>{{ t('accounts.removeConfirm', { name: a.name }) }}</p>
          <div class="ac-foot"><button type="button" class="btn sm" (click)="confirmRemove.set(null)">{{ t('common.cancel') }}</button><button type="button" class="btn sm danger" (click)="remove(a)">{{ t('accounts.remove') }}</button></div>
        </div>
      </div>
    }
    @if (dialog(); as d) {
      <tg-account-dialog [agent]="d.agent" [account]="d.account" [loginOnly]="d.loginOnly" (closed)="closeDialog()" />
    }
  `,
})
export class AccountsPanel {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly DEFAULT = DEFAULT_ACCOUNT;
  protected readonly accounts = inject(AccountsService);
  private readonly backend = inject(AgentBackend);
  protected readonly agents = ACCOUNT_AGENTS;
  protected readonly defaultOnly: AgentId[] = ['kiro', 'gemini'];
  protected readonly menu = signal<string | null>(null);
  protected readonly confirmRemove = signal<Account | null>(null);
  protected readonly dialog = signal<{ agent: AgentId; account: Account | null; loginOnly: boolean } | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly defaultGateway = signal<string | null>(null);
  protected readonly tests = signal<Record<string, { ok: boolean; text: string }>>({});

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    await this.accounts.refresh();
    for (const agent of this.agents) {
      for (const a of this.accounts.of(agent)) {
        void this.accounts.refreshInfo(agent, a.id);
        if (a.kind === 'subscription') void this.accounts.refreshUsage(agent, a.id);
      }
    }
    try {
      const settings = JSON.parse(await this.backend.importClaudeSettings()) as { env?: Record<string, string> };
      this.defaultGateway.set(settings.env?.['ANTHROPIC_BASE_URL'] ?? null);
    } catch { /* No warning without the file. */ }
  }

  protected initial(a: Account): string {
    return a.id === DEFAULT_ACCOUNT ? '·' : (a.name.trim()[0] ?? '?').toUpperCase();
  }

  protected kindKey(a: Account): I18nKey {
    return `accounts.kind.${a.kind}` as I18nKey;
  }

  protected subtitle(a: Account): string {
    const info = this.accounts.info()[a.id === DEFAULT_ACCOUNT ? accountKey(a.agent, a.id) : a.id];
    if (a.kind === 'gateway') return this.itemValue(a, 'ANTHROPIC_MODEL') ?? '';
    if (info?.loggedIn) return [info.email, info.plan].filter(Boolean).join(' · ');
    if (a.id === DEFAULT_ACCOUNT && !info) return t('accounts.defaultSub', { agent: this.meta[a.agent].name });
    return info ? t('accounts.notSignedIn') : '';
  }

  protected itemValue(a: Account, key: string): string | null {
    return a.items.find((i) => i.key === key)?.value ?? null;
  }

  protected windows(a: Account): LimitWindow[] {
    const all = this.accounts.usage()[accountKey(a.agent, a.id)] ?? [];
    return all.filter((w) => WINDOWS.includes(w.id));
  }

  protected windowLabel(id: string): string {
    return t(`accounts.window.${id}` as I18nKey);
  }

  protected pct(w: LimitWindow): number {
    return Math.round(Math.min(1, Math.max(0, w.utilization)) * 100);
  }

  protected async use(agent: AgentId, id: string): Promise<void> {
    this.error.set(null);
    try { await this.accounts.use(agent, id); } catch (e) { this.error.set(errorText(e)); }
  }

  protected add(agent: AgentId): void {
    this.dialog.set({ agent, account: null, loginOnly: false });
  }

  protected edit(agent: AgentId, account: Account): void {
    this.menu.set(null);
    this.dialog.set({ agent, account, loginOnly: false });
  }

  protected relogin(agent: AgentId, account: Account): void {
    this.menu.set(null);
    this.dialog.set({ agent, account, loginOnly: true });
  }

  protected closeDialog(): void {
    this.dialog.set(null);
    void this.load();
  }

  protected async toggleVia(a: Account): Promise<void> {
    if (!a.viaGateway) { this.edit(a.agent, a); return; }
    this.error.set(null);
    try { await this.accounts.save({ ...a, viaGateway: { ...a.viaGateway, enabled: !a.viaGateway.enabled } }, {}); } catch (e) { this.error.set(errorText(e)); }
  }

  protected async test(agent: AgentId, a: Account): Promise<void> {
    try {
      const r = await this.backend.testConnection(agent, a.id);
      this.tests.update((all) => ({ ...all, [a.id]: { ok: r.ok, text: r.ok ? t('accounts.testOk', { ms: r.ms }) : t('accounts.testFail', { status: r.status }) } }));
    } catch (e) {
      this.tests.update((all) => ({ ...all, [a.id]: { ok: false, text: errorText(e) } }));
    }
  }

  protected async remove(a: Account): Promise<void> {
    this.confirmRemove.set(null);
    this.error.set(null);
    try { await this.accounts.remove(a.id); } catch (e) { this.error.set(errorText(e)); }
  }
}
