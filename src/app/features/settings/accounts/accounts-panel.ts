import { Component, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../../core/backend';
import { Account, AgentId, LimitWindow } from '../../../core/protocol';
import { I18nKey, t } from '../../../i18n/translate';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { ACCOUNT_AGENTS, AccountsService, DEFAULT_ACCOUNT, accountKey } from '../../../services/agents/accounts.service';
import { errorText } from '../../../shared/utils/errors';
import { AccountDialog } from './account-dialog';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { RunsService } from '../../../services/runs/runs.service';
import { limitLevel, limitView } from '../../../services/usage/limits';
import { fmtDate, fmtNumber, fmtTime } from '../../../shared/utils/format';

type CardState = 'use' | 'ready' | 'out';
type Filter = 'all' | AgentId;
interface CardWindow { id: string; name: string; value: string; pct: number; level: 'ok' | 'warn' | 'hit'; note: string }
interface Card {
  key: string; id: string; agent: AgentId; agentName: string; name: string; plan: string; mail: string;
  state: CardState; windows: CardWindow[];
  /** The saved account behind the card; `account` is null for the default login, which has no edit or remove. */
  source: Account | null; account: Account | null;
  /** A plan login of Claude or Codex that is signed in. */
  canSignOut: boolean;
}
const ALL_AGENTS: AgentId[] = ['claude', 'codex', 'gemini', 'kiro'];
/** The board names agents by their short name: "Claude", not "Claude Code". */
const shortName = (a: AgentId) => AGENT_META[a].name.replace(/ (Code|CLI)$/, '');
const WINDOW_NAMES: Record<string, I18nKey> = {
  five_hour: 'accounts.win.fiveHour', seven_day: 'accounts.win.week', monthly: 'accounts.win.monthly', bonus: 'accounts.win.bonus', daily: 'accounts.win.daily',
};
/** "max_20x" → "Max 20x", Codex "pro" → "ChatGPT Pro", Kiro "Kiro Pro+" → "Pro+", as on the board. */
function planName(agent: AgentId, plan: string): string {
  const words = plan.replace(/^Kiro\s+/i, '').split(/[_\s]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return `${agent === 'codex' && !/^chatgpt/i.test(plan) ? 'ChatGPT ' : ''}${words.join(' ')}`;
}
/** "3:40 PM" today, "Mon 9:00 AM" this week, "Jan 1" further out, as on the board. */
function fmtWhen(ms: number, now: number): string {
  const day = 86_400_000;
  if (ms - now < day && new Date(ms).getDate() === new Date(now).getDate()) return fmtTime(ms);
  if (ms - now < 7 * day) return `${fmtDate(ms, { weekday: 'short' })} ${fmtTime(ms)}`;
  return fmtDate(ms, { month: 'short', day: 'numeric' });
}

/** Cài đặt › Tài khoản (board SettingsAccounts): one card per login, filters by agent, limits on each card. */
@Component({
  selector: 'tg-accounts-panel',
  imports: [AccountDialog, AgentAvatar],
  template: `
    <div class="ac-head">
      <p class="ac-lead">{{ t('accounts.boardLeadBefore') }}<b>{{ t('accounts.inUseCap') }}</b>{{ t('accounts.boardLeadAfter') }}</p>
      <button type="button" class="btn primary" (click)="add()">{{ t('settings.addAccount') }}</button>
    </div>
    <div class="ac-filters">
      @for (f of filters(); track f.id) {
        <button type="button" class="ac-filter" [attr.aria-pressed]="filter() === f.id" (click)="filter.set(f.id)">
          @if (f.id !== 'all') { <tg-agent-avatar [agent]="f.id" [size]="15" /> }{{ f.label }}<span>{{ f.count }}</span>
        </button>
      }
      <span class="ac-updated">{{ updatedText() }} · <button type="button" class="link" (click)="load()">{{ t('accounts.refresh') }}</button></span>
    </div>
    @if (defaultGateway(); as url) {
      <p class="st-callout warn">{{ t('accounts.defaultGateway', { url }) }}</p>
    }
    <div class="ac-grid">
      @for (c of cards(); track c.key) {
        <article class="ac-card" [class.on]="c.state === 'use'" [attr.data-agent]="c.agent">
          <div class="ac-card-head">
            <tg-agent-avatar [agent]="c.agent" [size]="26" />
            <span class="ac-card-name"><b>{{ c.name }}</b><span>{{ c.agentName }} · {{ c.plan }}</span></span>
            <span class="st-status" [attr.data-state]="c.state">{{ t(stateLabel[c.state]) }}</span>
          </div>
          <span class="mono ac-mail">{{ c.mail }}</span>
          <div class="ac-meters">
            @for (w of c.windows; track w.id) {
              <div class="ac-w">
                <div class="ac-w-top"><span>{{ w.name }}</span><b class="mono">{{ w.value }}</b></div>
                <div class="ac-bar"><span [style.width.%]="w.pct" [attr.data-level]="w.level"></span></div>
                @if (w.note) { <span class="ac-w-note">{{ w.note }}</span> }
              </div>
            }
          </div>
          <div class="ac-actions">
            @switch (c.state) {
              @case ('use') { <button type="button" class="btn ac-in-use" disabled>✓ {{ t('accounts.inUseCap') }}</button> }
              @case ('out') { @if (c.source) { <button type="button" class="btn primary" (click)="relogin(c.agent, c.source!)">{{ t('accounts.signIn') }}</button> } }
              @default { <button type="button" class="btn primary" (click)="use(c.agent, c.id)">{{ t('accounts.useFor', { agent: c.agentName }) }}</button> }
            }
            @if (c.state === 'out' && c.account) {
              <button type="button" class="btn" (click)="confirmRemove.set(c.account)">{{ t('accounts.remove') }}</button>
            } @else if (c.canSignOut) {
              <button type="button" class="btn" [disabled]="busy() === c.key" (click)="signOut(c)">{{ t('accounts.signOut') }}</button>
            } @else if (c.account) {
              <button type="button" class="btn" (click)="edit(c.agent, c.account)">{{ t('accounts.edit') }}</button>
            }
            @if (c.account; as a) {
              <div class="pop-anchor ac-more">
                <button type="button" class="btn ac-more-btn" [attr.aria-label]="t('accounts.more', { name: a.name })" aria-haspopup="true" [attr.aria-expanded]="menu() === a.id" (click)="menu.set(menu() === a.id ? null : a.id)">⋯</button>
                @if (menu() === a.id) {
                  <div class="pop ac-menu" role="menu">
                    <button role="menuitem" class="opt" (click)="edit(c.agent, a)">{{ t('accounts.edit') }}</button>
                    @if (a.kind === 'subscription') { <button role="menuitem" class="opt" (click)="relogin(c.agent, a)">{{ t('accounts.login') }}</button> }
                    @if (a.viaGateway?.url) { <button role="menuitem" class="opt" (click)="toggleVia(a); menu.set(null)">{{ a.viaGateway?.enabled ? t('accounts.viaTurnOff') : t('accounts.viaTurnOn') }}</button> }
                    @if (a.viaGateway?.enabled) { <button role="menuitem" class="opt" (click)="test(c.agent, a); menu.set(null)">{{ t('accounts.test') }}</button> }
                    <button role="menuitem" class="opt danger" (click)="confirmRemove.set(a); menu.set(null)">{{ t('accounts.remove') }}</button>
                  </div>
                }
              </div>
            }
          </div>
          @if (c.account && tests()[c.account.id]; as r) { <span class="ac-res" [class.bad]="!r.ok" role="status">{{ r.text }}</span> }
        </article>
      }
    </div>
    @if (error(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }

    @if (confirmRemove(); as a) {
      <div class="ac-backdrop" (click)="confirmRemove.set(null)">
        <div class="ac-dialog ac-confirm" role="alertdialog" aria-modal="true" (click)="$event.stopPropagation()">
          <p>{{ t('accounts.removeConfirm', { name: a.name }) }}</p>
          <div class="ac-foot"><button type="button" class="btn" (click)="confirmRemove.set(null)">{{ t('common.cancel') }}</button><button type="button" class="btn danger" (click)="remove(a)">{{ t('accounts.remove') }}</button></div>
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
  private readonly runs = inject(RunsService);
  protected readonly filter = signal<Filter>('all');
  protected readonly loadedAt = signal<number | null>(null);
  protected readonly now = signal(Date.now());
  protected readonly stateLabel: Record<CardState, I18nKey> = { use: 'accounts.inUseCap', ready: 'accounts.notInUse', out: 'accounts.signedOut' };
  protected readonly menu = signal<string | null>(null);
  protected readonly confirmRemove = signal<Account | null>(null);
  protected readonly dialog = signal<{ agent: AgentId; account: Account | null; loginOnly: boolean } | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly defaultGateway = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly tests = signal<Record<string, { ok: boolean; text: string }>>({});

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    await this.accounts.refresh();
    this.backend.accountLimits().then((list) => this.runs.limits.update((all) => ({ ...all, ...Object.fromEntries(list.map((l) => [l.agent, l])) })), () => {});
    this.loadedAt.set(Date.now());
    this.now.set(Date.now());
    for (const agent of ACCOUNT_AGENTS) {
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

  /** Every login: the accounts of Claude and Codex, and the CLI's own login of Gemini and Kiro. */
  protected readonly all = computed<Card[]>(() => {
    const now = this.now();
    return ALL_AGENTS.flatMap((agent) => {
      // Gateways live in Cài đặt › Proxy (board SettingsProxies), not here.
      const list = ACCOUNT_AGENTS.includes(agent) ? this.accounts.of(agent).filter((a) => a.kind !== 'gateway') : [null];
      return list.map((acc) => this.card(agent, acc, now));
    });
  });
  protected readonly cards = computed(() => this.all().filter((c) => this.filter() === 'all' || c.agent === this.filter()));
  protected readonly filters = computed(() => {
    const all = this.all();
    return [
      { id: 'all' as Filter, label: t('accounts.filterAll'), count: all.length },
      ...ALL_AGENTS.map((a) => ({ id: a as Filter, label: shortName(a), count: all.filter((c) => c.agent === a).length })),
    ];
  });
  protected readonly updatedText = computed(() => {
    const at = this.loadedAt();
    if (at === null) return t('accounts.limitsLoading');
    return t('accounts.limitsUpdated', { s: Math.max(0, Math.round((this.now() - at) / 1000)) });
  });

  private card(agent: AgentId, acc: Account | null, now: number): Card {
    const id = acc?.id ?? DEFAULT_ACCOUNT;
    const info = ACCOUNT_AGENTS.includes(agent) ? this.accounts.info()[accountKey(agent, id)] : undefined;
    const inUse = ACCOUNT_AGENTS.includes(agent) ? this.accounts.active(agent) === id : true;
    const signedOut = !!info && !info.loggedIn && acc?.kind !== 'gateway';
    const state: CardState = signedOut ? 'out' : inUse ? 'use' : 'ready';
    const raw = (ACCOUNT_AGENTS.includes(agent) ? this.accounts.usage()[accountKey(agent, id)] : null)
      ?? (id === DEFAULT_ACCOUNT ? this.runs.limits()[agent]?.windows : null) ?? [];
    const windows = signedOut ? this.placeholders(agent, t('accounts.signInForLimits'))
      : raw.length ? raw.map((w) => this.window(w, now))
      : this.placeholders(agent, agent === 'gemini' ? t('accounts.noLimitsGemini') : acc?.kind === 'gateway' ? t('accounts.noLimitsGateway') : t('accounts.noLimitsYet'));
    const canSignOut = ACCOUNT_AGENTS.includes(agent) && !signedOut && !!info?.loggedIn && (acc?.kind ?? 'subscription') === 'subscription';
    const gateway = acc?.kind === 'gateway' ? this.itemValue(acc, 'ANTHROPIC_BASE_URL') : null;
    const reported = info?.plan ?? raw.find((w) => w.plan)?.plan;
    const plan = gateway ? t('accounts.kind.gateway') : reported ? planName(agent, reported) : acc && acc.kind !== 'subscription' ? t(this.kindKey(acc)) : t('accounts.cliLogin');
    return {
      key: `${agent}:${id}`, id, agent, agentName: shortName(agent),
      name: acc && id !== DEFAULT_ACCOUNT ? acc.name : t('accounts.default'),
      plan, mail: gateway ?? info?.email ?? '—', state, windows, canSignOut, source: acc, account: acc && id !== DEFAULT_ACCOUNT ? acc : null,
    };
  }

  private window(w: LimitWindow, now: number): CardWindow {
    const v = limitView(w, now);
    const name = WINDOW_NAMES[w.id] ? t(WINDOW_NAMES[w.id]) : v.name;
    const n = (x: number) => fmtNumber(x, { maximumFractionDigits: 0 });
    const value = v.credits ? `${n(v.credits.used)} / ${n(v.credits.limit)}` : `${v.percent}%`;
    const pct = v.credits ? Math.min(100, Math.round((v.credits.used / Math.max(1, v.credits.limit)) * 100)) : Math.min(100, v.percent);
    const note = v.reset || (pct === 0 && w.id === 'five_hour') ? t('accounts.notStarted')
      : w.resetsAt ? t(w.id === 'bonus' ? 'accounts.expires' : 'accounts.resets', { when: fmtWhen(w.resetsAt, now) }) : '';
    return { id: w.id, name, value, pct, level: limitLevel({ status: w.status, utilization: pct / 100 }), note };
  }

  /** Rows with "—" where no numbers exist yet: the windows the agent would have, the reason on the first. */
  private placeholders(agent: AgentId, reason: string): CardWindow[] {
    const ids = agent === 'gemini' ? ['daily'] : agent === 'kiro' ? ['monthly'] : ['five_hour', 'seven_day'];
    return ids.map((id, i) => ({ id, name: t(WINDOW_NAMES[id]), value: '—', pct: 0, level: 'ok' as const, note: i === 0 ? reason : '' }));
  }

  protected kindKey(a: Account): I18nKey {
    return `accounts.kind.${a.kind}` as I18nKey;
  }

  protected itemValue(a: Account, key: string): string | null {
    return a.items.find((i) => i.key === key)?.value ?? null;
  }

  protected async use(agent: AgentId, id: string): Promise<void> {
    this.error.set(null);
    try { await this.accounts.use(agent, id); } catch (e) { this.error.set(errorText(e)); }
  }

  /** The dialog starts on the filtered agent when it can have several accounts. */
  protected add(): void {
    const f = this.filter();
    this.dialog.set({ agent: f !== 'all' && ACCOUNT_AGENTS.includes(f) ? f : 'claude', account: null, loginOnly: false });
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

  protected async signOut(c: Card): Promise<void> {
    this.error.set(null);
    this.busy.set(c.key);
    try { await this.accounts.signOut(c.agent, c.id); } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(null); }
  }

  protected async remove(a: Account): Promise<void> {
    this.confirmRemove.set(null);
    this.error.set(null);
    try { await this.accounts.remove(a.id); } catch (e) { this.error.set(errorText(e)); }
  }
}
