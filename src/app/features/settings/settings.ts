import { ThemeService } from '../../services/app/theme.service';
import { BackdropSettings } from './backdrop-settings';
import { AccountsPanel } from './accounts/accounts-panel';
import { NetworkSettings } from './network-settings';
import { Component, computed, inject, signal } from '@angular/core';
import { AgentsPanel } from '../agents/agents-panel';
import { Integrations } from '../connections/integrations';
import { DiagnosticsService } from '../../services/app/diagnostics.service';
import { SETTINGS_ORDER, SettingsTab, UiService } from '../../services/app/ui.service';
import { VersionService } from '../../services/app/version.service';
import { PriceSettings } from './price-settings';
import { ResourceMeter } from '../../layout/resource-meter';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { AgentsService } from '../../services/agents/agents.service';
import { AccountsService } from '../../services/agents/accounts.service';
import { I18nService, type LangPref } from '../../services/app/i18n.service';
import { KEYS } from '../../shared/utils/keys';
import { t, type I18nKey } from '../../i18n/translate';

interface TabDef { id: SettingsTab; label: I18nKey; lead: I18nKey }

/** Cài đặt: a page header with one row of tabs, one kind of row for every setting (design v2). */
@Component({
  selector: 'tg-settings',
  imports: [AccountsPanel, NetworkSettings, AgentsPanel, AgentAvatar, BackdropSettings, Integrations, PriceSettings, ResourceMeter],
  template: `
    <div class="st-shell">
      <header class="st-page">
        <h1>{{ t('settings.title') }}</h1>
        <p>{{ t('settings.lead') }}</p>
        <div class="st-tabs" role="tablist" aria-orientation="horizontal" [attr.aria-label]="t('settings.sections')" (keydown)="move($event)">
          @for (tab of tabs; track tab.id) {
            <button class="st-tab" type="button" role="tab" [id]="'set-' + tab.id" [attr.aria-selected]="ui.settingsTab() === tab.id" [attr.aria-controls]="'set-panel'"
              [tabIndex]="ui.settingsTab() === tab.id ? 0 : -1" [attr.data-count]="count(tab.id)" (click)="ui.settingsTab.set(tab.id)">{{ t(tab.label) }}</button>
          }
        </div>
      </header>

      <div class="st-main" id="set-panel" role="tabpanel" [attr.aria-labelledby]="'set-' + ui.settingsTab()">
        <div class="st-col" [class.wide]="ui.settingsTab() === 'connections'">
        <p class="st-lead">{{ t(current().lead) }}</p>
        @switch (ui.settingsTab()) {
          @case ('general') {
            <section class="st-group">
              <h3>{{ t('settings.langTitle') }}</h3>
              <div class="st-box">
                <div class="st-row">
                  <div class="st-row-text"><h4>{{ t('settings.langUi') }}</h4><p>{{ t('settings.langLead') }}</p></div>
                  <div class="st-seg" role="group" [attr.aria-label]="t('settings.langTitle')">
                    @for (option of langs; track option.id) {
                      <button type="button" [attr.aria-pressed]="i18n.pref() === option.id" (click)="i18n.pref.set(option.id)">{{ t(option.label) }}</button>
                    }
                  </div>
                </div>
              </div>
            </section>
            <section class="st-group">
              <h3>{{ t('settings.colorGroup') }}</h3>
              <div class="st-box">
                <div class="st-row">
                  <div class="st-row-text"><h4>{{ t('settings.mode') }}</h4><p>{{ t('settings.modeLead') }}</p></div>
                  <div class="st-seg" role="group" [attr.aria-label]="t('settings.mode')">
                    @for (option of modes; track option.id) {
                      <button type="button" [attr.aria-pressed]="theme.mode() === option.id" (click)="theme.mode.set(option.id)">{{ t(option.label) }}</button>
                    }
                  </div>
                </div>
                <div class="st-row">
                  <div class="st-row-text"><h4>{{ t('settings.accent') }}</h4><p>{{ t('settings.accentLead') }}</p></div>
                  <div class="st-swatches" role="group" [attr.aria-label]="t('settings.accent')">
                    @for (option of accents; track option.id) {
                      <button class="st-swatch" type="button" [attr.data-accent]="option.id" [attr.aria-label]="option.label" [attr.title]="option.label" [attr.aria-pressed]="theme.accent() === option.id" (click)="theme.accent.set(option.id)"></button>
                    }
                  </div>
                </div>
              </div>
            </section>
            <tg-backdrop-settings />
            <section class="st-group">
              <h3>{{ t('settings.motion') }}</h3>
              <div class="st-box">
                <div class="st-row">
                  <div class="st-row-text"><h4>{{ t('settings.motionEffects') }}</h4><p>{{ t('settings.motionLead') }}</p></div>
                  <div class="st-seg" role="group" [attr.aria-label]="t('settings.motion')">
                    @for (option of motions; track option.id) {
                      <button type="button" [attr.aria-pressed]="theme.motion() === option.id" (click)="theme.motion.set(option.id)">{{ t(option.label) }}</button>
                    }
                  </div>
                </div>
              </div>
            </section>
            <section class="st-group">
              <h3>{{ t('settings.shortcuts') }}</h3>
              <div class="st-box">
                @for (s of shortcuts; track s.label) {
                  <div class="st-row"><div class="st-row-text"><h4>{{ t(s.label) }}</h4></div><kbd class="st-kbd">{{ s.keys }}</kbd></div>
                }
              </div>
            </section>
          }
          @case ('agents') { <tg-agents-panel /> }
          @case ('accounts') { <tg-accounts-panel /> }
          @case ('network') { <tg-network-settings /> }
          @case ('connections') { <tg-integrations /> }
          @case ('budget') { <div id="set-prices"><tg-price-settings /></div> }
          @case ('diagnostics') {
            <div class="set-diag st-stack">
              <section class="st-group">
                <h3>{{ t('settings.agentsFound') }}<span class="spacer"></span>
                  <button class="btn ghost sm" (click)="agents.refresh()" [disabled]="agents.checking()">{{ agents.checking() ? t('settings.agentsDetecting') : t('settings.agentsRedetect') }}</button>
                </h3>
                <div class="st-box">
                  @for (a of agents.agents(); track a.id) {
                    <div class="st-row lead">
                      <tg-agent-avatar class="st-logo" [agent]="a.id" [size]="18" />
                      <div class="st-row-text"><h4>{{ a.name }}</h4><span class="st-where" [title]="a.path ?? ''">{{ a.path ?? t('settings.notOnPath') }}</span></div>
                      <span class="mono" [class.dim]="!a.path" [attr.data-tone]="a.path ? 'ok' : 'wait'">{{ a.path ? (a.version ?? '—') : t('settings.agentMissingShort') }}</span>
                    </div>
                  } @empty {
                    <div class="st-empty"><p>{{ t('settings.agentsNotDetected') }}</p></div>
                  }
                </div>
              </section>
              <section class="st-group">
                <h3>{{ t('settings.report') }}</h3>
                <div class="st-box">
                  <div class="st-row">
                    <div class="st-row-text"><h4>{{ t('settings.diag') }}</h4><p>{{ t('settings.diagLead') }}</p>
                      @if (diag.saved(); as p) { <p class="ok-text ellipsis" role="status" [title]="p">{{ t('settings.saved', { path: p }) }}</p> }
                      @if (diag.failed(); as e) { <p class="error-text" role="alert">{{ e }}</p> }
                    </div>
                    <button class="btn sm" [disabled]="busy()" (click)="save()">{{ t('settings.diagSave') }}</button>
                  </div>
                </div>
              </section>
            </div>
          }
          @case ('about') {
            <div class="set-about st-stack">
              <section class="st-group">
                <h3>{{ t('settings.version') }}</h3>
                <div class="st-box">
                  @if (version.label()) {
                    <div class="st-row">
                      <div class="st-row-text">
                        <h4>TG Studio <span class="mono dim">{{ version.label() }}</span>
                          @if (version.latest()?.newer) { <span class="tag warn">{{ t('settings.newer', { version: version.latest()!.latest }) }}</span> }
                        </h4>
                        <p class="set-ver-note">{{ version.title() }}</p>
                        @if (version.current(); as v) { <span class="st-where">commit {{ v.commit }}</span> }
                      </div>
                      <button class="btn sm set-version" [class.newer]="version.latest()?.newer" [disabled]="version.checking()" [title]="version.title()" (click)="version.check()">{{ version.checking() ? t('settings.checking') : t('settings.checkUpdate') }}</button>
                    </div>
                  }
                </div>
              </section>
              <section class="st-group">
                <h3>{{ t('settings.resources') }}</h3>
                <div class="st-box">
                  <div class="st-row">
                    <div class="st-row-text"><h4>{{ t('settings.resourcesUse') }}</h4><p>{{ t('settings.resourcesLead') }}</p></div>
                    <tg-resource-meter />
                  </div>
                </div>
              </section>
            </div>
          }
        }
        </div>
      </div>
    </div>
  `,
})
export class Settings {
  protected readonly t = t;
  protected readonly i18n = inject(I18nService);
  protected readonly langs: { id: LangPref; label: I18nKey }[] = [
    { id: 'system', label: 'settings.langSystem' },
    { id: 'vi', label: 'settings.langVi' },
    { id: 'en', label: 'settings.langEn' },
  ];
  protected readonly theme = inject(ThemeService);
  protected readonly modes = [{ id: 'system', label: 'settings.modeSystem' }, { id: 'dark', label: 'settings.modeDark' }, { id: 'light', label: 'settings.modeLight' }] as const;
  protected readonly accents = [{ id: 'amber', label: 'Amber' }, { id: 'ember', label: 'Ember' }, { id: 'moss', label: 'Moss' }, { id: 'tide', label: 'Tide' }, { id: 'plum', label: 'Plum' }] as const;
  protected readonly motions = [{ id: 'full', label: 'settings.motionFull' }, { id: 'light', label: 'settings.motionLight' }, { id: 'off', label: 'settings.motionOff' }] as const;
  protected readonly shortcuts: { label: I18nKey; keys: string }[] = [
    { label: 'settings.scNewChat', keys: KEYS.newChat },
    { label: 'settings.scSearch', keys: KEYS.search },
    { label: 'settings.scQuickOpen', keys: KEYS.quickOpen },
    { label: 'settings.scSidebar', keys: KEYS.sidebar },
    { label: 'settings.scModel', keys: KEYS.model },
    { label: 'settings.scViews', keys: KEYS.views },
  ];
  protected readonly ui = inject(UiService);
  protected readonly agents = inject(AgentsService);
  private readonly accounts = inject(AccountsService);
  protected readonly diag = inject(DiagnosticsService);
  protected readonly version = inject(VersionService);
  protected readonly busy = signal(false);
  private readonly all: TabDef[] = [
    { id: 'general', label: 'settings.tab.general', lead: 'settings.leadGeneral' },
    { id: 'agents', label: 'settings.tab.agents', lead: 'settings.agentsLead' },
    { id: 'accounts', label: 'settings.tab.accounts', lead: 'settings.leadAccounts' },
    { id: 'connections', label: 'settings.tab.connections', lead: 'settings.leadConnections' },
    { id: 'network', label: 'settings.tab.network', lead: 'settings.leadNetwork' },
    { id: 'budget', label: 'settings.tab.budget', lead: 'settings.leadBudget' },
    { id: 'diagnostics', label: 'settings.tab.diagnostics', lead: 'settings.leadDiagnostics' },
    { id: 'about', label: 'settings.tab.about', lead: 'settings.leadAbout' },
  ];
  private readonly tab = (id: SettingsTab) => this.all.find((x) => x.id === id)!;
  /** Board order: the agent-facing tabs first, app preferences after. */
  protected readonly tabs: TabDef[] = SETTINGS_ORDER.map((id) => this.tab(id));
  protected readonly current = computed(() => this.tab(this.ui.settingsTab()));

  /** Quiet counts beside a section: installed agents, extra accounts. */
  protected count(id: SettingsTab): string | null {
    if (id === 'agents') { const n = this.agents.agents().filter((a) => a.path).length; return n ? String(n) : null; }
    if (id === 'accounts') { const n = this.accounts.state().accounts.length; return n ? String(n) : null; }
    return null;
  }

  /** Arrow keys, Home and End move between tabs and wrap (WAI-ARIA tabs, automatic activation). */
  protected move(e: KeyboardEvent): void {
    const ids = this.tabs.map((x) => x.id);
    const i = ids.indexOf(this.ui.settingsTab());
    const next = e.key === 'ArrowRight' ? (i + 1) % ids.length : e.key === 'ArrowLeft' ? (i - 1 + ids.length) % ids.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    this.ui.settingsTab.set(ids[next]);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`#set-${ids[next]}`)?.focus();
  }

  protected async save(): Promise<void> {
    this.busy.set(true);
    try {
      await this.diag.export();
    } finally {
      this.busy.set(false);
    }
  }
}
