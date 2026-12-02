import { Component, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AgentId, ProxyMode, ProxySettings } from '../../core/protocol';
import { I18nKey, t } from '../../i18n/translate';
import { AGENT_META } from '../../services/agents/agent-meta';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { errorText } from '../../shared/utils/errors';

const AGENTS: AgentId[] = ['claude', 'codex', 'kiro', 'gemini'];

/** Cài đặt › Mạng: an optional proxy for the agents. Off by default. */
@Component({
  selector: 'tg-network-settings',
  imports: [AgentAvatar],
  template: `
    <section class="ap-settings nw-settings" [attr.aria-label]="t('settings.tab.network')">
      <p class="dim nw-lead">{{ t('network.lead') }}</p>
      <div class="ap-description"><h2>{{ t('network.proxy') }}</h2><p>{{ t('network.proxyLead') }}</p></div>
      <div class="ap-options" role="group" [attr.aria-label]="t('network.proxy')">
        @for (m of modes; track m.id) {
          <button type="button" [attr.aria-pressed]="draft().mode === m.id" (click)="patch({ mode: m.id })">{{ t(m.label) }}</button>
        }
      </div>
      <div class="ap-description" [class.nw-off]="draft().mode !== 'manual'"><h2>{{ t('network.address') }}</h2><p>{{ t('network.addressLead') }}</p></div>
      <div class="nw-fields" [class.nw-off]="draft().mode !== 'manual'">
        <label class="field">{{ t('network.url') }}<input id="nw-url" class="mono" [disabled]="draft().mode !== 'manual'" [value]="draft().url" placeholder="http://proxy.example:3128" (input)="patch({ url: $any($event.target).value })" /></label>
        <div class="nw-two">
          <label class="field">{{ t('network.user') }}<input id="nw-user" class="mono" autocomplete="off" [disabled]="draft().mode !== 'manual'" [value]="draft().username" (input)="patch({ username: $any($event.target).value })" /></label>
          <label class="field">{{ t('network.password') }}<input id="nw-pass" class="mono" type="password" autocomplete="off" [disabled]="draft().mode !== 'manual'" [placeholder]="draft().hasPassword ? t('network.passwordSaved') : ''" (input)="password.set($any($event.target).value)" /></label>
        </div>
        <label class="field">{{ t('network.noProxy') }}<input id="nw-no" class="mono" [disabled]="draft().mode !== 'manual'" [value]="draft().noProxy" placeholder="localhost, 127.0.0.1, *.corp.example" (input)="patch({ noProxy: $any($event.target).value })" /></label>
      </div>
      <div class="ap-description" [class.nw-off]="draft().mode === 'off'"><h2>{{ t('network.appliesTo') }}</h2><p>{{ t('network.appliesToLead') }}</p></div>
      <div class="nw-agents" [class.nw-off]="draft().mode === 'off'">
        @for (a of agents; track a) {
          <label class="nw-agent"><input type="checkbox" [disabled]="draft().mode === 'off'" [checked]="draft().agents.includes(a)" (change)="toggle(a)" /><tg-agent-avatar [agent]="a" [size]="14" />{{ meta[a].name }}</label>
        }
      </div>
      <div class="nw-actions">
        <button type="button" class="btn primary sm" [disabled]="busy()" (click)="save()">{{ t('common.save') }}</button>
        @if (note(); as n) { <span class="dim nw-note">{{ n }}</span> }
        @if (error(); as e) { <span class="nw-error" role="alert">{{ e }}</span> }
      </div>
      @if (saved().mode === 'off') { <p class="nw-state">{{ t('network.offNote') }}</p> }
      <div class="ap-description"><h2>{{ t('network.check') }}</h2><p>{{ t('network.checkLead') }}</p></div>
      <div class="nw-check">
        <button type="button" class="btn sm" [disabled]="checking()" (click)="check()">{{ t('network.check') }}</button>
        <ul class="nw-results">
          @for (a of agents; track a) {
            @if (results()[a]; as r) {
              <li><tg-agent-avatar [agent]="a" [size]="14" /><span>{{ meta[a].name }}</span><span class="nw-res" [class.bad]="!r.ok">{{ r.text }}</span></li>
            }
          }
        </ul>
      </div>
    </section>
  `,
})
export class NetworkSettings {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly agents = AGENTS;
  private readonly backend = inject(AgentBackend);
  protected readonly modes: { id: ProxyMode; label: I18nKey }[] = [
    { id: 'off', label: 'network.off' }, { id: 'system', label: 'network.system' }, { id: 'manual', label: 'network.manual' },
  ];
  private readonly empty: ProxySettings = { mode: 'off', url: '', username: '', noProxy: '', agents: [...AGENTS], hasPassword: false };
  protected readonly saved = signal<ProxySettings>(this.empty);
  protected readonly draft = signal<ProxySettings>(this.empty);
  /** Typed this time; undefined keeps the saved one. */
  protected readonly password = signal<string | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly checking = signal(false);
  protected readonly note = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly results = signal<Partial<Record<AgentId, { ok: boolean; text: string }>>>({});

  constructor() {
    this.backend.getProxy().then((p) => { this.saved.set(p); this.draft.set(p); }).catch(() => {});
  }

  protected patch(change: Partial<ProxySettings>): void {
    this.draft.update((d) => ({ ...d, ...change }));
    this.note.set(null);
  }

  protected toggle(a: AgentId): void {
    const agents = this.draft().agents;
    this.patch({ agents: agents.includes(a) ? agents.filter((x) => x !== a) : [...agents, a] });
  }

  protected async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const saved = await this.backend.saveProxy({ ...this.draft(), url: this.draft().url.trim() }, this.password());
      this.saved.set(saved);
      this.draft.set(saved);
      this.password.set(undefined);
      this.note.set(t('network.saved'));
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async check(): Promise<void> {
    this.checking.set(true);
    this.results.set({});
    await Promise.all(AGENTS.map(async (a) => {
      try {
        const r = await this.backend.testConnection(a);
        const text = r.ok ? t('network.ok', { ms: r.ms }) : r.status === 407 ? t('network.proxyAuth') : t('network.status', { status: r.status });
        this.results.update((all) => ({ ...all, [a]: { ok: r.ok, text } }));
      } catch (e) {
        this.results.update((all) => ({ ...all, [a]: { ok: false, text: errorText(e) } }));
      }
    }));
    this.checking.set(false);
  }
}
