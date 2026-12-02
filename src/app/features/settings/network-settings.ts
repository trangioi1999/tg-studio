import { Component, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AgentId, ProxyMode, ProxySettings } from '../../core/protocol';
import { I18nKey, t } from '../../i18n/translate';
import { AGENT_META } from '../../services/agents/agent-meta';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { errorText } from '../../shared/utils/errors';
import { IS_MAC } from '../../shared/utils/keys';

const AGENTS: AgentId[] = ['claude', 'codex', 'kiro', 'gemini'];
const URL_OK = /^(https?|socks5h?):\/\/\S+$/i;

interface Result { ok: boolean; status: number; ms: number; error?: string }

/** Cài đặt › Mạng: an optional proxy for the agents (design A). Off by default. */
@Component({
  selector: 'tg-network-settings',
  imports: [AgentAvatar],
  template: `
    <section class="st-group">
      <h3>{{ t('network.proxy') }}</h3>
      <div class="st-box">
        <div class="nw-modes" role="radiogroup" [attr.aria-label]="t('network.proxy')">
          @for (m of modes(); track m.id) {
            <button type="button" class="st-choice" role="radio" [attr.aria-checked]="draft().mode === m.id" (click)="patch({ mode: m.id })">
              <span class="st-radio"></span>
              <span><strong>{{ t(m.label) }}</strong><small>{{ t(m.lead) }}</small></span>
              <span></span>
            </button>
          }
        </div>
        @if (draft().mode === 'manual') {
          <div class="nw-fields">
            <label class="st-field"><span>{{ t('network.url') }}</span>
              <input id="nw-url" class="st-input mono" [class.bad]="urlBad()" [value]="draft().url" placeholder="http://proxy.example:3128" (input)="patch({ url: $any($event.target).value })" />
              @if (urlBad()) { <span class="err" role="alert">{{ t('network.urlBad') }}</span> }
            </label>
            <div class="nw-two">
              <label class="st-field"><span>{{ t('network.user') }}</span><input id="nw-user" class="st-input" autocomplete="off" [value]="draft().username" (input)="patch({ username: $any($event.target).value })" /></label>
              <label class="st-field"><span>{{ t('network.password') }}</span><input id="nw-pass" class="st-input" type="password" autocomplete="off" [placeholder]="draft().hasPassword ? t('network.passwordSaved') : ''" (input)="setPassword($any($event.target).value)" /></label>
            </div>
            <label class="st-field"><span>{{ t('network.noProxy') }}</span>
              <input id="nw-no" class="st-input mono" [value]="draft().noProxy" placeholder="*.corp.example, 10.0.0.0/8" (input)="patch({ noProxy: $any($event.target).value })" />
              <span class="hint">{{ t('network.noProxyHint') }}</span>
            </label>
          </div>
        }
      </div>
    </section>

    @if (draft().mode !== 'off') {
      <section class="st-group">
        <h3>{{ t('network.appliesTo') }}</h3>
        <div class="st-box nw-chips">
          @for (a of agents; track a) {
            <button type="button" class="nw-chip" [attr.aria-pressed]="draft().agents.includes(a)" (click)="toggle(a)"><tg-agent-avatar [agent]="a" [size]="16" />{{ meta[a].name }}</button>
          }
        </div>
      </section>
    }

    @if (saved().mode !== 'off') {
      <section class="st-group">
        <h3>{{ t('network.results') }}<span class="spacer"></span>
          @if (checkedAt()) { <span class="dim nw-when">{{ t('network.checkedNoTokens') }}</span> }
          <button type="button" class="btn ghost sm" [disabled]="checking()" (click)="check()">{{ checking() ? t('network.checking') : t('network.check') }}</button>
        </h3>
        <div class="st-box nw-results">
          @for (a of checkedAgents(); track a) {
            <div class="st-row lead">
              <tg-agent-avatar class="st-logo" [agent]="a" [size]="24" />
              <div class="st-row-text"><h4>{{ meta[a].name }}</h4>@if (results()[a]; as r) { @if (!r.ok) { <p>{{ hint(r) }}</p> } }</div>
              @if (results()[a]; as r) {
                @if (r.ok) { <span class="st-status ok mono">{{ t('network.ok', { ms: r.ms }) }}</span> }
                @else if (r.status === 407) { <button type="button" class="btn sm" (click)="focusLogin()">{{ t('network.fixLogin') }}</button> }
                @else { <span class="st-status fail">{{ r.status ? t('network.status', { status: r.status }) : t('network.noAnswer') }}</span> }
              } @else { <span class="st-status">{{ checking() ? t('network.checking') : t('network.notChecked') }}</span> }
            </div>
          }
        </div>
      </section>
    }

    @if (dirty()) {
      <div class="nw-unsaved" role="status">
        <span class="st-status wait">{{ t('network.unsaved') }}</span>
        @if (error(); as e) { <span class="nw-error">{{ e }}</span> }
        <span class="spacer"></span>
        <button type="button" class="btn ghost sm" (click)="reset()">{{ t('network.discard') }}</button>
        <button type="button" class="btn primary sm" [disabled]="busy() || urlBad()" (click)="save()">{{ t('network.saveCheck') }}</button>
      </div>
    }
  `,
})
export class NetworkSettings {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly agents = AGENTS;
  private readonly backend = inject(AgentBackend);
  /** Only macOS has a system proxy setting the core reads; elsewhere it reads the variables. */
  protected readonly isMac = signal(IS_MAC);
  protected readonly modes = computed<{ id: ProxyMode; label: I18nKey; lead: I18nKey }[]>(() => [
    { id: 'off', label: 'network.off', lead: 'network.offLead' },
    { id: 'system', label: 'network.system', lead: this.isMac() ? 'network.systemLead' : 'network.systemLeadEnv' },
    { id: 'manual', label: 'network.manual', lead: 'network.manualLead' },
  ]);
  private readonly empty: ProxySettings = { mode: 'off', url: '', username: '', noProxy: '', agents: [...AGENTS], hasPassword: false };
  protected readonly saved = signal<ProxySettings>(this.empty);
  protected readonly draft = signal<ProxySettings>(this.empty);
  /** Typed this time; undefined keeps the saved one. */
  protected readonly password = signal<string | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly checking = signal(false);
  protected readonly checkedAt = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly results = signal<Partial<Record<AgentId, Result>>>({});
  protected readonly dirty = computed(() => this.password() !== undefined || JSON.stringify(this.draft()) !== JSON.stringify(this.saved()));
  protected readonly urlBad = computed(() => this.draft().mode === 'manual' && !!this.draft().url.trim() && !URL_OK.test(this.draft().url.trim()));
  protected readonly checkedAgents = computed(() => AGENTS.filter((a) => this.saved().agents.includes(a)));

  constructor() {
    this.backend.getProxy().then((p) => { this.saved.set(p); this.draft.set(p); }).catch(() => {});
  }

  protected patch(change: Partial<ProxySettings>): void {
    this.draft.update((d) => ({ ...d, ...change }));
    this.error.set(null);
  }

  protected setPassword(value: string): void {
    this.password.set(value || undefined);
  }

  protected toggle(a: AgentId): void {
    const agents = this.draft().agents;
    this.patch({ agents: agents.includes(a) ? agents.filter((x) => x !== a) : [...agents, a] });
  }

  protected reset(): void {
    this.draft.set(this.saved());
    this.password.set(undefined);
    this.error.set(null);
  }

  /** Saves, then checks every agent it applies to: one action, as the user thinks of it. */
  async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const saved = await this.backend.saveProxy({ ...this.draft(), url: this.draft().url.trim() }, this.password());
      this.saved.set(saved);
      this.draft.set(saved);
      this.password.set(undefined);
    } catch (e) {
      this.error.set(errorText(e));
      return;
    } finally {
      this.busy.set(false);
    }
    if (this.saved().mode !== 'off') {
      queueMicrotask(() => document.querySelector('.nw-results')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
      await this.check();
    }
  }

  async check(): Promise<void> {
    this.checking.set(true);
    this.results.set({});
    await Promise.all(this.checkedAgents().map(async (a) => {
      let r: Result;
      try { r = await this.backend.testConnection(a); } catch (e) { r = { ok: false, status: 0, ms: 0, error: errorText(e) }; }
      this.results.update((all) => ({ ...all, [a]: r }));
    }));
    this.checking.set(false);
    this.checkedAt.set(Date.now());
  }

  /** What to do about a failed check, in words. */
  protected hint(r: Result): string {
    if (r.status === 407) return t('network.hint407');
    if (r.error) return r.error;
    return r.status ? t('network.hintStatus') : t('network.hintNone');
  }

  protected focusLogin(): void {
    if (this.draft().mode !== 'manual') this.patch({ mode: 'manual' });
    queueMicrotask(() => document.getElementById('nw-user')?.focus());
  }
}
