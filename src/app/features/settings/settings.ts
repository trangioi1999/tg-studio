import { ThemeService } from '../../services/app/theme.service';
import { BackdropSettings } from './backdrop-settings';
import { AccountsPanel } from './accounts/accounts-panel';
import { NetworkSettings } from './network-settings';
import { Component, computed, inject, signal } from '@angular/core';
import { AgentsPanel } from '../agents/agents-panel';
import { Integrations } from '../connections/integrations';
import { DiagnosticsService } from '../../services/app/diagnostics.service';
import { SettingsTab, UiService } from '../../services/app/ui.service';
import { VersionService } from '../../services/app/version.service';
import { PriceSettings } from './price-settings';
import { ResourceMeter } from '../../layout/resource-meter';
import { UsageScreen } from '../usage/usage-screen';
import { ProjectSettingsForm } from '../../layout/project-settings';
import { WorkspaceService } from '../../services/workspace.service';
import { AgentsService } from '../../services/agents/agents.service';
import { AccountsService } from '../../services/agents/accounts.service';
import { I18nService, type LangPref } from '../../services/app/i18n.service';
import { KEYS } from '../../shared/utils/keys';
import { t, type I18nKey } from '../../i18n/translate';

interface TabDef { id: SettingsTab; label: I18nKey; lead: I18nKey }

/** Line icons of the section list, one stroke set (paths of a 24 px box). */
const ICONS: Record<SettingsTab, string> = {
  general: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
  appearance: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 4v16',
  project: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  agents: 'M6 5h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM8 10l2 2-2 2M12 14h4',
  accounts: 'M12 5.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM5 20a7 7 0 0 1 14 0',
  connections: 'M9 7H6a4 4 0 0 0 0 8h3M15 7h3a4 4 0 0 1 0 8h-3M8 11h8',
  network: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c2.5 3 2.5 13 0 16M12 4c-2.5 3-2.5 13 0 16',
  usage: 'M5 19v-8M12 19V5M19 19v-6',
  about: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8h.01',
};

/** Cài đặt: grouped sections on the left, one kind of row for every setting (design A). */
@Component({
  selector: 'tg-settings',
  imports: [AccountsPanel, NetworkSettings, AgentsPanel, BackdropSettings, Integrations, PriceSettings, ResourceMeter, UsageScreen, ProjectSettingsForm],
  template: `
    <div class="st-shell">
      <nav class="st-nav" role="tablist" aria-orientation="vertical" [attr.aria-label]="t('settings.sections')">
        <h1>{{ t('settings.title') }}</h1>
        @for (group of groups; track group.label) {
          <div class="st-nav-group">{{ t(group.label) }}</div>
          @for (tab of group.tabs; track tab.id) {
            <button class="st-nav-row" role="tab" [id]="'set-' + tab.id" [attr.aria-selected]="ui.settingsTab() === tab.id" [attr.data-count]="count(tab.id)" (click)="ui.settingsTab.set(tab.id)">
              <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="icons[tab.id]"/></svg>{{ t(tab.label) }}</button>
          }
        }
      </nav>

      <div class="st-main" role="tabpanel" [attr.aria-labelledby]="'set-' + ui.settingsTab()">
        <div class="st-col" [class.wide]="ui.settingsTab() === 'usage' || ui.settingsTab() === 'connections'">
        @if (ui.settingsTab() !== 'usage') {
          <header class="st-head">
            <div class="st-head-text"><h2>{{ title() }}</h2><p>{{ t(current().lead) }}</p></div>
          </header>
        }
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
              <h3>{{ t('settings.shortcuts') }}</h3>
              <div class="st-box">
                @for (s of shortcuts; track s.label) {
                  <div class="st-row"><div class="st-row-text"><h4>{{ t(s.label) }}</h4></div><kbd class="st-kbd">{{ s.keys }}</kbd></div>
                }
              </div>
            </section>
          }
          @case ('appearance') {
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
          }
          @case ('project') {
            @if (workspace.folder()) {
              <section class="st-group">
                <h3>{{ t('settings.folder') }}</h3>
                <div class="st-box"><div class="st-row"><div class="st-row-text"><h4>{{ projectName() }}</h4><span class="st-where">{{ workspace.folder() }}</span></div></div></div>
              </section>
              <tg-project-settings [root]="workspace.folder()" />
            } @else {
              <div class="st-box st-empty"><h4>{{ t('settings.projectNone') }}</h4></div>
            }
          }
          @case ('agents') { <tg-agents-panel /> }
          @case ('accounts') { <tg-accounts-panel /> }
          @case ('network') { <tg-network-settings /> }
          @case ('connections') { <tg-integrations /> }
          @case ('usage') {
            <tg-usage-screen />
            <div id="set-prices"><tg-price-settings /></div>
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
        }
        </div>
      </div>
    </div>
  `,
})
export class Settings {
  protected readonly t = t;
  protected readonly icons = ICONS;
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
  ];
  protected readonly ui = inject(UiService);
  protected readonly workspace = inject(WorkspaceService);
  private readonly agents = inject(AgentsService);
  private readonly accounts = inject(AccountsService);
  protected readonly projectName = computed(() => this.workspace.folder().split(/[\\/]/).filter(Boolean).at(-1) ?? '');
  protected readonly diag = inject(DiagnosticsService);
  protected readonly version = inject(VersionService);
  protected readonly busy = signal(false);
  private readonly all: TabDef[] = [
    { id: 'general', label: 'settings.tab.general', lead: 'settings.leadGeneral' },
    { id: 'appearance', label: 'settings.tab.appearance', lead: 'settings.leadAppearance' },
    { id: 'project', label: 'settings.tab.project', lead: 'settings.leadProject' },
    { id: 'agents', label: 'settings.tab.agents', lead: 'settings.agentsLead' },
    { id: 'accounts', label: 'settings.tab.accounts', lead: 'settings.leadAccounts' },
    { id: 'connections', label: 'settings.tab.connections', lead: 'settings.leadConnections' },
    { id: 'network', label: 'settings.tab.network', lead: 'settings.leadNetwork' },
    { id: 'usage', label: 'settings.tab.usage', lead: 'usage.lead' },
    { id: 'about', label: 'settings.tab.about', lead: 'settings.leadAbout' },
  ];
  private readonly tab = (id: SettingsTab) => this.all.find((x) => x.id === id)!;
  protected readonly groups: { label: I18nKey; tabs: TabDef[] }[] = [
    { label: 'settings.groupApp', tabs: [this.tab('general'), this.tab('appearance')] },
    { label: 'settings.groupWork', tabs: [this.tab('project'), this.tab('agents'), this.tab('accounts'), this.tab('connections'), this.tab('network')] },
    { label: 'settings.groupSystem', tabs: [this.tab('usage'), this.tab('about')] },
  ];
  protected readonly current = computed(() => this.tab(this.ui.settingsTab()));
  protected readonly title = computed(() => this.ui.settingsTab() === 'project' && this.projectName() ? this.projectName() : t(this.current().label));

  /** Quiet counts beside a section: installed agents, extra accounts. */
  protected count(id: SettingsTab): string | null {
    if (id === 'agents') { const n = this.agents.agents().filter((a) => a.path).length; return n ? String(n) : null; }
    if (id === 'accounts') { const n = this.accounts.state().accounts.length; return n ? String(n) : null; }
    return null;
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
