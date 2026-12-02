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
import { Page } from '../../shared/ui/page';
import { PriceSettings } from './price-settings';
import { ResourceMeter } from '../../layout/resource-meter';
import { UsageScreen } from '../usage/usage-screen';
import { ProjectSettingsForm } from '../../layout/project-settings';
import { WorkspaceService } from '../../services/workspace.service';
import { I18nService, type LangPref } from '../../services/app/i18n.service';
import { t, type I18nKey } from '../../i18n/translate';

/** Cài đặt: every option of the app in one place, sections on the left (spec 5.7). */
@Component({
  selector: 'tg-settings',
  imports: [AccountsPanel, NetworkSettings, AgentsPanel, BackdropSettings, Integrations, Page, PriceSettings, ResourceMeter, UsageScreen, ProjectSettingsForm],
  template: `
    <tg-page [title]="t('settings.title')" [lead]="t('settings.lead')">
      <div class="set-layout">
        <nav class="set-nav" role="tablist" aria-orientation="vertical" [attr.aria-label]="t('settings.sections')">
          @for (tab of tabs; track tab.id) {
            <button class="set-nav-row" role="tab" [id]="'set-' + tab.id" [attr.aria-selected]="ui.settingsTab() === tab.id" (click)="ui.settingsTab.set(tab.id)">{{ t(tab.label) }}</button>
          }
        </nav>
        <div class="set-pane" role="tabpanel" [attr.aria-labelledby]="'set-' + ui.settingsTab()">
        @switch (ui.settingsTab()) {
          @case ('general') {
            <section class="ap-settings" [attr.aria-label]="t('settings.tab.general')">
              <div class="ap-description"><h2>{{ t('settings.langTitle') }}</h2><p>{{ t('settings.langLead') }}</p></div>
              <div class="ap-options" role="group" [attr.aria-label]="t('settings.langTitle')">
                @for (option of langs; track option.id) {
                  <button type="button" [attr.aria-pressed]="i18n.pref() === option.id" (click)="i18n.pref.set(option.id)">{{ t(option.label) }}</button>
                }
              </div>
            </section>
          }
          @case ('appearance') {
            <section class="ap-settings" [attr.aria-label]="t('settings.tab.appearance')">
              <div class="ap-description"><h2>{{ t('settings.mode') }}</h2><p>{{ t('settings.modeLead') }}</p></div>
              <div class="ap-options" role="group" [attr.aria-label]="t('settings.mode')">
                @for (option of modes; track option.id) {
                  <button type="button" [attr.aria-pressed]="theme.mode() === option.id" (click)="theme.mode.set(option.id)">{{ t(option.label) }}</button>
                }
              </div>
              <div class="ap-description"><h2>{{ t('settings.accent') }}</h2><p>{{ t('settings.accentLead') }}</p></div>
              <div class="ap-swatches" role="group" [attr.aria-label]="t('settings.accent')">
                @for (option of accents; track option.id) {
                  <button class="ap-swatch" type="button" [attr.data-accent]="option.id" [attr.aria-label]="option.label" [attr.title]="option.label" [attr.aria-pressed]="theme.accent() === option.id" (click)="theme.accent.set(option.id)"></button>
                }
              </div>
              <tg-backdrop-settings />
              <div class="ap-description"><h2>{{ t('settings.preview') }}</h2><p>{{ t('settings.previewLead') }}</p></div>
              <div class="ap-previews">
                @for (preview of previews; track preview.id) {
                  <div class="ap-preview" [attr.data-theme]="preview.id" [attr.data-accent]="theme.accent()">
                    <strong>{{ preview.label }}</strong>
                    <span class="ap-preview-accent"></span><span class="ap-preview-line"></span><span class="ap-preview-short"></span>
                  </div>
                }
              </div>
              <div class="ap-description"><h2>{{ t('settings.motion') }}</h2><p>{{ t('settings.motionLead') }}</p></div>
              <div class="ap-options" role="group" [attr.aria-label]="t('settings.motion')">
                @for (option of motions; track option.id) {
                  <button type="button" [attr.aria-pressed]="theme.motion() === option.id" (click)="theme.motion.set(option.id)">{{ t(option.label) }}</button>
                }
              </div>
            </section>
          }
          @case ('project') {
            <section class="set-section" aria-labelledby="set-project-h">
              <div class="ap-description"><h2 id="set-project-h">{{ projectName() || t('settings.tab.project') }}</h2><p>{{ t('settings.projectLead') }}</p></div>
              @if (workspace.folder()) {
                <tg-project-settings [root]="workspace.folder()" />
              } @else {
                <p class="dim">{{ t('settings.projectNone') }}</p>
              }
            </section>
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
            <div class="set-section set-about">
              <section class="pg-card set-card" aria-labelledby="set-ver-h">
                <div class="pg-card-head"><h2 id="set-ver-h">{{ t('settings.version') }}</h2></div>
                <div class="set-card-body">
                  @if (version.label()) {
                    <div class="set-ver-row">
                      <span class="mono" [title]="version.title()">{{ version.label() }}@if (version.current(); as v) { · commit {{ v.commit }} }</span>
                      @if (version.latest()?.newer) { <span class="tag warn">{{ t('settings.newer', { version: version.latest()!.latest }) }}</span> }
                      <span class="spacer"></span>
                      <button class="btn sm set-version" [class.newer]="version.latest()?.newer" [disabled]="version.checking()" [title]="version.title()" (click)="version.check()">{{ version.checking() ? t('settings.checking') : t('settings.checkUpdate') }}</button>
                    </div>
                    <p class="dim set-ver-note">{{ version.title() }}</p>
                  }
                </div>
              </section>
              <section class="pg-card set-card" aria-labelledby="set-res-h">
                <div class="pg-card-head"><h2 id="set-res-h">{{ t('settings.resources') }}</h2></div>
                <div class="set-card-body">
                  <p class="dim">{{ t('settings.resourcesLead') }}</p>
                  <tg-resource-meter />
                </div>
              </section>
              <section class="pg-card set-card" aria-labelledby="set-diag-h">
                <div class="pg-card-head"><h2 id="set-diag-h">{{ t('settings.diag') }}</h2></div>
                <div class="set-card-body">
                  <p class="dim">{{ t('settings.diagLead') }}</p>
                  <div class="row-end">
                    <button class="btn primary sm" [disabled]="busy()" (click)="save()">{{ t('settings.diagSave') }}</button>
                  </div>
                  @if (diag.saved(); as p) { <p class="ok-text ellipsis" role="status" [title]="p">{{ t('settings.saved', { path: p }) }}</p> }
                  @if (diag.failed(); as e) { <p class="error-text" role="alert">{{ e }}</p> }
                </div>
              </section>
            </div>
          }
        }
        </div>
      </div>
    </tg-page>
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
  protected readonly accents = [{ id: 'ember', label: 'Ember' }, { id: 'moss', label: 'Moss' }, { id: 'tide', label: 'Tide' }, { id: 'plum', label: 'Plum' }] as const;
  protected readonly motions = [{ id: 'full', label: 'settings.motionFull' }, { id: 'light', label: 'settings.motionLight' }, { id: 'off', label: 'settings.motionOff' }] as const;
  protected readonly previews = [{ id: 'kiln', label: 'Kiln' }, { id: 'bisque', label: 'Bisque' }] as const;
  protected readonly ui = inject(UiService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly projectName = computed(() => this.workspace.folder().split(/[\\/]/).filter(Boolean).at(-1) ?? '');
  protected readonly diag = inject(DiagnosticsService);
  protected readonly version = inject(VersionService);
  protected readonly busy = signal(false);
  protected readonly tabs: { id: SettingsTab; label: I18nKey }[] = [
    { id: 'general', label: 'settings.tab.general' },
    { id: 'appearance', label: 'settings.tab.appearance' },
    { id: 'project', label: 'settings.tab.project' },
    { id: 'agents', label: 'settings.tab.agents' },
    { id: 'accounts', label: 'settings.tab.accounts' },
    { id: 'connections', label: 'settings.tab.connections' },
    { id: 'network', label: 'settings.tab.network' },
    { id: 'usage', label: 'settings.tab.usage' },
    { id: 'about', label: 'settings.tab.about' },
  ];

  protected async save(): Promise<void> {
    this.busy.set(true);
    try {
      await this.diag.export();
    } finally {
      this.busy.set(false);
    }
  }
}
