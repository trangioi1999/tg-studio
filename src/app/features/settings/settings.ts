import { ThemeService } from '../../services/app/theme.service';
import { BackdropSettings } from './backdrop-settings';
import { AccountsPanel } from './accounts/accounts-panel';
import { NetworkSettings } from './network-settings';
import { ProxyList } from './proxies/proxy-list';
import { Component, inject, signal } from '@angular/core';
import { AgentsPanel } from '../agents/agents-panel';
import { Integrations } from '../connections/integrations';
import { DiagnosticsService } from '../../services/app/diagnostics.service';
import { SETTINGS_ORDER, SettingsTab, UiService } from '../../services/app/ui.service';
import { VersionService } from '../../services/app/version.service';
import { PriceSettings } from './price-settings';
import { ResourceMeter } from '../../layout/resource-meter';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { AgentsService } from '../../services/agents/agents.service';
import { I18nService, type LangPref } from '../../services/app/i18n.service';
import { IS_MAC } from '../../shared/utils/keys';

const MOD = IS_MAC ? '⌘' : 'Ctrl';
import { t, type I18nKey } from '../../i18n/translate';

interface TabDef { id: SettingsTab; label: I18nKey }

/** Cài đặt: a page header with one row of tabs, one kind of row for every setting (design v2). */
@Component({
  selector: 'tg-settings',
  imports: [AccountsPanel, ProxyList, NetworkSettings, AgentsPanel, AgentAvatar, BackdropSettings, Integrations, PriceSettings, ResourceMeter],
  template: `
    <div class="st-shell">
      <div class="st-wrap">
      <header class="st-page">
        <h1>{{ t('settings.title') }}</h1>
        <p>{{ t('settings.lead') }}</p>
      </header>
      <div class="st-tabs" role="tablist" aria-orientation="horizontal" [attr.aria-label]="t('settings.sections')" (keydown)="move($event)">
        @for (tab of tabs; track tab.id) {
          <button class="st-tab" type="button" role="tab" [id]="'set-' + tab.id" [attr.aria-selected]="ui.settingsTab() === tab.id" aria-controls="set-panel"
            [tabIndex]="ui.settingsTab() === tab.id ? 0 : -1" (click)="ui.settingsTab.set(tab.id)">{{ t(tab.label) }}</button>
        }
      </div>

      <div class="st-panel" id="set-panel" role="tabpanel" [attr.aria-labelledby]="'set-' + ui.settingsTab()">
        @switch (ui.settingsTab()) {
          @case ('general') {
            <div class="gn-grid">
              <div class="gn-col">
                <div class="st-box gn-card gn-rows">
                  <div class="gn-row">
                    <span class="gn-text"><b>{{ t('settings.langTitle') }}</b><span>{{ t('settings.langLead') }}</span></span>
                    <div class="st-seg" role="group" [attr.aria-label]="t('settings.langTitle')">
                      @for (option of langs; track option.id) {
                        <button type="button" [attr.aria-pressed]="i18n.pref() === option.id" (click)="i18n.pref.set(option.id)">{{ t(option.label) }}</button>
                      }
                    </div>
                  </div>
                  <div class="gn-row">
                    <span class="gn-text"><b>{{ t('settings.mode') }}</b><span>{{ t('settings.modeLead') }}</span></span>
                    <div class="st-seg" role="group" [attr.aria-label]="t('settings.mode')">
                      @for (option of modes; track option.id) {
                        <button type="button" [attr.aria-pressed]="theme.mode() === option.id" (click)="theme.mode.set(option.id)">{{ t(option.label) }}</button>
                      }
                    </div>
                  </div>
                  <div class="gn-row">
                    <span class="gn-text"><b>{{ t('settings.textSize') }}</b><span>{{ t('settings.textSizeLead') }}</span></span>
                    <div class="st-seg" role="group" [attr.aria-label]="t('settings.textSize')">
                      @for (option of sizes; track option.id) {
                        <button type="button" [attr.aria-pressed]="theme.textSize() === option.id" (click)="theme.textSize.set(option.id)">{{ t(option.label) }}</button>
                      }
                    </div>
                  </div>
                </div>
                <tg-backdrop-settings />
              </div>
              <div class="st-box gn-card gn-keys">
                <div class="gn-card-head"><b>{{ t('settings.shortcuts') }}</b><span class="gn-push">{{ t(keysNote) }}</span></div>
                @for (s of shortcuts; track s.label) {
                  <div class="gn-key"><span>{{ t(s.label) }}</span>@for (k of s.keys; track $index) { <kbd class="kbd">{{ k }}</kbd> }</div>
                }
              </div>
            </div>
          }
          @case ('agents') { <tg-agents-panel /> }
          @case ('accounts') { <tg-accounts-panel /> }
          @case ('proxies') { <tg-proxy-list /> }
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
  /** Board order: System, English, Tiếng Việt. */
  protected readonly langs: { id: LangPref; label: I18nKey }[] = [
    { id: 'system', label: 'settings.langSystem' },
    { id: 'en', label: 'settings.langEn' },
    { id: 'vi', label: 'settings.langVi' },
  ];
  protected readonly theme = inject(ThemeService);
  protected readonly modes = [{ id: 'system', label: 'settings.modeSystem' }, { id: 'light', label: 'settings.modeLight' }, { id: 'dark', label: 'settings.modeDark' }] as const;
  protected readonly sizes = [{ id: 'small', label: 'settings.textSmall' }, { id: 'default', label: 'settings.textDefault' }, { id: 'large', label: 'settings.textLarge' }] as const;
  protected readonly keysNote: I18nKey = IS_MAC ? 'settings.keysNoteMac' : 'settings.keysNoteOther';
  /** The board's list, each key a chip. */
  protected readonly shortcuts: { label: I18nKey; keys: string[] }[] = [
    { label: 'settings.scNewChat', keys: [MOD, 'N'] },
    { label: 'settings.scSearch', keys: [MOD, 'K'] },
    { label: 'settings.scQuickOpen', keys: [MOD, 'P'] },
    { label: 'settings.scSidebar', keys: [MOD, 'B'] },
    { label: 'settings.scViews', keys: [MOD, '1–3'] },
    { label: 'settings.scPanel', keys: [MOD, 'J'] },
    { label: 'settings.scSend', keys: ['⏎'] },
    { label: 'settings.scNewLine', keys: ['⇧', '⏎'] },
    { label: 'settings.scStop', keys: ['Esc'] },
    { label: 'settings.scApprove', keys: [MOD, '⏎'] },
  ];
  protected readonly ui = inject(UiService);
  protected readonly agents = inject(AgentsService);
  protected readonly diag = inject(DiagnosticsService);
  protected readonly version = inject(VersionService);
  protected readonly busy = signal(false);
  private readonly all: TabDef[] = [
    { id: 'general', label: 'settings.tab.general' },
    { id: 'agents', label: 'settings.tab.agents' },
    { id: 'accounts', label: 'settings.tab.accounts' },
    { id: 'proxies', label: 'settings.tab.proxies' },
    { id: 'connections', label: 'settings.tab.connections' },
    { id: 'network', label: 'settings.tab.network' },
    { id: 'budget', label: 'settings.tab.budget' },
    { id: 'diagnostics', label: 'settings.tab.diagnostics' },
    { id: 'about', label: 'settings.tab.about' },
  ];
  private readonly tab = (id: SettingsTab) => this.all.find((x) => x.id === id)!;
  /** Board order: the agent-facing tabs first, app preferences after. */
  protected readonly tabs: TabDef[] = SETTINGS_ORDER.map((id) => this.tab(id));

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
