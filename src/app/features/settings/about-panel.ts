import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { ResourceReport } from '../../core/protocol';
import { t } from '../../i18n/translate';
import { resourceRows } from '../../services/app/resources';
import { VersionService } from '../../services/app/version.service';
import { RunsService } from '../../services/runs/runs.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { errorText } from '../../shared/utils/errors';
import { fmtBytes, fmtCpu, fmtDate } from '../../shared/utils/format';

const REPO = 'https://github.com/trangioi1999/tg-studio';
const VISIBLE_MS = 5_000;
const HIDDEN_MS = 15_000;

/** "3 h ago" for the last update check. */
export function agoText(ms: number, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - ms) / 60_000));
  if (min < 1) return t('about.justNow');
  if (min < 60) return t('about.minAgo', { n: min });
  return t('about.hAgo', { n: Math.round(min / 60) });
}

/** Cài đặt › Giới thiệu (board `SettingsAbout`): version and updates, links, resources per run. */
@Component({
  selector: 'tg-about-panel',
  imports: [AgentAvatar],
  template: `
    <div class="abt-grid set-about">
      <div class="abt-col">
        <div class="abt-card abt-version">
          <div class="abt-id">
            <span class="abt-logo" aria-hidden="true">TG</span>
            <span class="abt-name"><b>TG Studio</b><span class="mono">{{ build() }}</span></span>
          </div>
          @if (version.latest()?.newer) {
            <div class="abt-update" role="status">
              <span class="abt-dot" aria-hidden="true"></span>
              <span class="abt-update-text"><b>{{ t('about.available', { version: version.latest()!.latest }) }}</b></span>
              <button type="button" class="btn abt-download" (click)="open(releaseUrl())">{{ t('about.download') }}</button>
            </div>
          }
          <div class="abt-check">
            <button type="button" class="btn set-version" [class.newer]="version.latest()?.newer" [disabled]="version.checking()" [title]="version.title()" (click)="version.check()">{{ version.checking() ? t('settings.checking') : t('settings.checkUpdate') }}</button>
            @if (version.error(); as e) { <span class="abt-err">{{ t('shell.versionCheckFailed', { error: e }) }}</span> }
            @else { <span>{{ checkedText() }}</span> }
          </div>
        </div>
        <div class="abt-card abt-links">
          <b>{{ t('about.links') }}</b>
          <button type="button" class="link" (click)="open(repo + '/blob/main/docs/user-guide.md')">{{ t('about.guide') }}</button>
          <button type="button" class="link" (click)="open(repo + '/blob/main/CHANGELOG.md')">{{ t('about.whatsNew', { version: minor() }) }}</button>
          <button type="button" class="link" (click)="open(repo + '/issues/new')">{{ t('about.report') }}</button>
          <span class="abt-credit">{{ t('about.credit') }}</span>
          @if (failed(); as e) { <span class="abt-err" role="alert">{{ e }}</span> }
        </div>
      </div>
      <div class="abt-card abt-res">
        <div class="abt-res-head">
          <b>{{ t('settings.resources') }}</b>
          <span class="abt-res-lead">{{ t('about.resLead') }}</span>
          @if (report(); as r) {
            <span class="abt-totals">
              <span><span class="st-lbl">CPU</span><b class="mono">{{ cpu(r.cpu) }}</b></span>
              <span><span class="st-lbl">{{ t('about.memory') }}</span><b class="mono">{{ bytes(r.memory) }}</b></span>
            </span>
          }
        </div>
        @if (resError(); as e) { <p class="abt-err">{{ t('shell.resFailed', { error: e }) }}</p> }
        @for (row of rows(); track row.key) {
          <div class="abt-proc" [class.dim]="!row.live">
            @if (row.agent) { <tg-agent-avatar [agent]="row.agent" [size]="16" /> } @else { <span class="abt-mark" aria-hidden="true">TG</span> }
            <span class="abt-proc-name"><span class="ellipsis" [title]="row.label">{{ row.label }}</span><span class="abt-proc-detail ellipsis" [title]="row.detail">{{ row.detail }}</span></span>
            <span class="abt-bar" aria-hidden="true"><span [style.width.%]="share(row.group.memory)"></span></span>
            <span class="mono abt-num">{{ cpu(row.group.cpu) }}</span>
            <span class="mono abt-num">{{ row.group.memory ? bytes(row.group.memory) : '—' }}</span>
          </div>
        }
        @if (report() && !report()!.webview) { <span class="abt-note">{{ t('about.webviewNote') }}</span> }
      </div>
    </div>
  `,
})
export class AboutPanel {
  protected readonly t = t;
  protected readonly repo = REPO;
  protected readonly version = inject(VersionService);
  private readonly runs = inject(RunsService);
  private readonly backend = inject(AgentBackend);
  protected readonly report = signal<ResourceReport | null>(null);
  protected readonly resError = signal<string | null>(null);
  protected readonly failed = signal<string | null>(null);
  private readonly now = signal(Date.now());
  protected readonly bytes = fmtBytes;
  protected readonly cpu = fmtCpu;

  protected readonly rows = computed(() => resourceRows(this.report(), this.runs.runs()));

  /** `v0.9.3 · a1c4e2f · built Dec 2, 2026 18:40` */
  protected readonly build = computed(() => {
    const v = this.version.current();
    if (!v) return '…';
    const parts = [`v${v.version}`, v.commit];
    if (v.builtAt) parts.push(t('about.built', { at: fmtDate(v.builtAt, { dateStyle: 'medium', timeStyle: 'short' }) }));
    return parts.join(' · ');
  });

  /** "0.10" for "What's new in 0.10": the newer release if there is one, else this build. */
  protected readonly minor = computed(() => {
    const v = this.version.latest()?.newer ? this.version.latest()!.latest : this.version.current()?.version ?? '';
    return v.split('.').slice(0, 2).join('.');
  });

  protected readonly checkedText = computed(() => {
    const at = this.version.checkedAt();
    return at ? t('about.checked', { ago: agoText(at, this.now()) }) : t('about.checksEvery');
  });

  protected releaseUrl(): string {
    return `${REPO}/releases/tag/v${this.version.latest()?.latest ?? ''}`;
  }

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const loop = async () => {
      try { this.report.set(await this.backend.resourceUsage()); this.resError.set(null); } catch (e) { this.resError.set(errorText(e)); }
      this.now.set(Date.now());
      if (!stopped) timer = setTimeout(loop, document.hidden ? HIDDEN_MS : VISIBLE_MS);
    };
    void loop();
    inject(DestroyRef).onDestroy(() => { stopped = true; clearTimeout(timer); });
  }

  /** Bar width: the row's share of the app's memory. */
  protected share(memory: number): number {
    const total = this.report()?.memory ?? 0;
    return total ? Math.round((memory / total) * 100) : 0;
  }

  protected async open(url: string): Promise<void> {
    this.failed.set(null);
    try { await this.backend.openUrl(url); } catch (e) { this.failed.set(errorText(e)); }
  }
}
