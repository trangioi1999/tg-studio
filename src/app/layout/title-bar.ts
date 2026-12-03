import { Component, computed, inject } from '@angular/core';
import { AgentBackend } from '../core/backend';
import { fmtTokens, fmtUsd } from '../shared/utils/format';
import { IS_MAC, KEYS } from '../shared/utils/keys';
import { costOf } from '../services/usage/pricing';
import { RunsService } from '../services/runs/runs.service';
import { UiService, View } from '../services/app/ui.service';
import { ThemeService } from '../services/app/theme.service';
import { I18nKey, t } from '../i18n/translate';
import { ResourceMeter } from './resource-meter';

/**
 * The bar over the main column (board `TopBar`): sidebar toggle, Back and Forward, the three
 * views in the middle, then the performance chip, the conversation's cost, the side panel
 * toggle (chat only) and the theme switch; window buttons on Windows and Linux.
 * The conversation's title, folder and branch head the chat itself (`tg-chat-header`).
 */
@Component({
  selector: 'tg-title-bar',
  imports: [ResourceMeter],
  template: `
    <header class="titlebar" data-tauri-drag-region>
      <button class="icon-btn" [attr.aria-pressed]="!ui.sidebarCollapsed()" [attr.aria-label]="t('shell.sidebar')"
        [title]="t(ui.sidebarCollapsed() ? 'shell.showSidebarKey' : 'shell.hideSidebarKey', { key: keys.sidebar })" (click)="ui.toggleSidebar()">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>
      </button>
      <button class="icon-btn" [disabled]="!ui.canBack()" [attr.aria-label]="t('shell.back')" [title]="t('shell.back')" (click)="ui.back()">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
      </button>
      <button class="icon-btn" [disabled]="!ui.canForward()" [attr.aria-label]="t('shell.forward')" [title]="t('shell.forward')" (click)="ui.forward()">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
      </button>
      @if (mock) { <span class="tb-chip" [title]="t('shell.mockTitle')">{{ t('shell.mock') }}</span> }
      <span class="spacer" data-tauri-drag-region></span>
      <div class="tb-views" role="tablist" [attr.aria-label]="t('shell.views')" [style.--tb-i]="viewIndex()">
        @if (viewIndex() >= 0) { <span class="tb-thumb" aria-hidden="true"></span> }
        @for (v of views; track v.id) {
          <button role="tab" type="button" [attr.aria-selected]="ui.view() === v.id" [class.on]="ui.view() === v.id" [title]="t(v.label) + ' · ' + keys.views" (click)="ui.setView(v.id)">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="v.icon"/></svg>{{ t(v.label) }}@if (v.id === 'agents' && waiting(); as n) { @for (c of [n]; track c) { <span class="tb-badge mo-bump" [attr.aria-label]="t('shell.pendingApprovals', { n: c })">{{ c }}</span> } }
          </button>
        }
      </div>
      <span class="spacer" data-tauri-drag-region></span>
      @if (cost(); as c) { <span class="tb-cost mono" [title]="t('shell.chatCost')">{{ c }}</span> }
      <tg-resource-meter class="tb-perf" />
      @if (ui.view() === 'chat') {
        <button class="icon-btn" [class.on]="ui.sideOpen()" [attr.aria-pressed]="ui.sideOpen()" [attr.aria-label]="t('shell.panel')" [title]="t(ui.sideOpen() ? 'shell.hidePanel' : 'shell.showPanel')" (click)="ui.sideOpen.set(!ui.sideOpen())">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>
        </button>
      }
      <button class="icon-btn tb-theme" [attr.aria-label]="t('shell.toggleTheme')" [title]="t('shell.toggleTheme')" (click)="toggleTheme()">
        @if (theme.resolved() === 'bisque') {
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>
        } @else {
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
        }
      </button>
      @if (!isMac) {
        <div class="win-controls">
          <button [attr.aria-label]="t('shell.minimize')" (click)="win('minimize')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg></button>
          <button [attr.aria-label]="t('shell.maximize')" (click)="win('maximize')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg></button>
          <button class="close" [attr.aria-label]="t('common.close')" (click)="win('close')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
        </div>
      }
    </header>
  `,
})
export class TitleBar {
  private readonly backend = inject(AgentBackend);
  protected readonly runs = inject(RunsService);
  protected readonly ui = inject(UiService);
  protected readonly theme = inject(ThemeService);
  /** Approval cards open in any conversation: the Agent view carries the count. */
  protected readonly waiting = computed(() => this.runs.runs().reduce((n, r) => n + r.permissions.length, 0));
  protected readonly isMac = IS_MAC;
  /** Board order: Chat, Agents, Code. */
  protected readonly views: { id: View; label: I18nKey; icon: string }[] = [
    { id: 'chat', label: 'shell.viewChat', icon: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z' },
    { id: 'agents', label: 'shell.viewAgents', icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
    { id: 'code', label: 'shell.viewCode', icon: 'M8 6l-6 6 6 6M16 6l6 6-6 6' },
  ];
  /** Where the sliding highlight sits; -1 off the three views (Settings, Usage…). */
  protected readonly viewIndex = computed(() => this.views.findIndex((v) => v.id === this.ui.view()));
  protected readonly mock = this.backend.mode === 'mock';
  protected readonly keys = KEYS;
  protected readonly t = t;
  /** Cost and tokens of the open conversation. */
  protected readonly cost = computed(() => {
    const r = this.runs.selected();
    if (!r || this.ui.screen() !== 'chat') return null;
    const all = this.runs.runs().filter((x) => (r.group ? x.group === r.group : x.thread === r.thread) && x.usage);
    if (!all.length) return null;
    const usd = all.reduce((n, x) => n + (costOf(x.agent, x.usage, x.startedAt, x.model).usd ?? 0), 0);
    const tok = all.reduce((n, x) => n + x.usage!.inputTokens + x.usage!.cachedInputTokens + x.usage!.outputTokens, 0);
    return `${fmtUsd(usd)} · ${fmtTokens(tok)} tok`;
  });

  /** One click flips what shows; "Theo hệ thống" stays a choice in Cài đặt › Chung. */
  protected toggleTheme(): void {
    this.theme.mode.set(this.theme.resolved() === 'bisque' ? 'dark' : 'light');
  }

  protected win(action: 'minimize' | 'maximize' | 'close'): void {
    void this.backend.windowAction(action).catch((e) => console.warn('Window action failed', e));
  }
}
