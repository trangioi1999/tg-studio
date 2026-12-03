import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { PathReport } from '../../core/protocol';
import { I18nKey, t } from '../../i18n/translate';
import { AGENT_META } from '../../services/agents/agent-meta';
import { AgentsService } from '../../services/agents/agents.service';
import { BundleParts, DEFAULT_PARTS, DiagnosticsService } from '../../services/app/diagnostics.service';
import { VersionService } from '../../services/app/version.service';
import { RunsService } from '../../services/runs/runs.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { copyText } from '../../shared/utils/clipboard';
import { fmtTime } from '../../shared/utils/format';

const PARTS: { id: keyof BundleParts; label: I18nKey }[] = [
  { id: 'versions', label: 'diag.partVersions' },
  { id: 'path', label: 'diag.partPath' },
  { id: 'log', label: 'diag.partLog' },
  { id: 'runs', label: 'diag.partRuns' },
  { id: 'projects', label: 'diag.partProjects' },
];

/** Cài đặt › Chẩn đoán (board `SettingsDiagnostics`): agents found, PATH, support bundle, detection log. */
@Component({
  selector: 'tg-diagnostics-panel',
  imports: [AgentAvatar],
  template: `
    <div class="dg-grid">
      <div class="dg-col">
        <div class="dg-card">
          <div class="dg-head">
            <b>{{ t('settings.agentsFound') }}</b>
            <span>{{ detectedText() }}</span>
            <button type="button" class="btn" [disabled]="agents.checking()" (click)="redetect()">{{ agents.checking() ? t('settings.agentsDetecting') : t('settings.agentsRedetect') }}</button>
          </div>
          @for (a of agents.agents(); track a.id) {
            <div class="dg-agent">
              <tg-agent-avatar [agent]="a.id" [size]="18" />
              <b>{{ short(a.id) }}</b>
              <span class="mono dg-path" [title]="a.path ?? ''">{{ a.path ?? t('diag.notOnPath') }}</span>
              @if (a.path) { <span class="mono dg-ver">{{ a.version ?? '—' }}</span> }
              @else { <button type="button" class="link dg-install" [title]="meta[a.id].install" (click)="copy(meta[a.id].install)">{{ copied() === a.id ? t('diag.copied') : t('diag.installGuide') }}</button> }
            </div>
          } @empty {
            <p class="dg-empty">{{ agents.checking() ? t('settings.agentsDetectingList') : t('settings.agentsNotDetected') }}</p>
          }
        </div>
        <div class="dg-card dg-pad">
          <div class="dg-title"><b>PATH</b><span>{{ t('diag.pathLead') }}</span></div>
          @for (e of path()?.entries ?? []; track $index) {
            <div class="dg-pathrow"><span class="mono" [title]="e.dir">{{ e.dir }}</span><span class="dg-src">{{ sourceLabel(e.source) }}</span></div>
          }
        </div>
      </div>
      <div class="dg-col">
        <div class="dg-card dg-pad dg-bundle">
          <b>{{ t('diag.bundle') }}</b>
          <span class="dg-lead">{{ t('diag.bundleLead') }}</span>
          <div class="dg-checks">
            @for (p of parts; track p.id) {
              <label class="dg-check"><input type="checkbox" [checked]="picked()[p.id]" (change)="toggle(p.id)" /><span class="dg-box" aria-hidden="true">✓</span>{{ t(p.label) }}</label>
            }
          </div>
          <div class="dg-actions">
            <button type="button" class="btn primary" [disabled]="busy()" (click)="save()">{{ t('diag.save') }}</button>
            <button type="button" class="btn" (click)="copySummary()">{{ summaryCopied() ? t('diag.copied') : t('diag.copySummary') }}</button>
          </div>
          @if (diag.saved(); as p) { <p class="ok-text ellipsis" role="status" [title]="p">{{ t('settings.saved', { path: p }) }}</p> }
          @if (diag.failed(); as e) { <p class="error-text" role="alert">{{ e }}</p> }
        </div>
        <div class="dg-log tg-terminal-scope" role="log" [attr.aria-label]="t('diag.log')">
          <span class="st-lbl">{{ t('diag.log') }}</span>
          @for (l of path()?.log ?? []; track $index) {
            <span class="mono" [attr.data-tone]="l.tone" [title]="l.text">{{ time(l.at) }} {{ l.text }}</span>
          } @empty {
            <span class="mono">{{ t('diag.logEmpty') }}</span>
          }
        </div>
      </div>
    </div>
  `,
})
export class DiagnosticsPanel implements OnInit {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly parts = PARTS;
  protected readonly agents = inject(AgentsService);
  protected readonly diag = inject(DiagnosticsService);
  private readonly version = inject(VersionService);
  private readonly runs = inject(RunsService);
  private readonly backend = inject(AgentBackend);
  protected readonly path = signal<PathReport | null>(null);
  protected readonly picked = signal<BundleParts>({ ...DEFAULT_PARTS });
  protected readonly busy = signal(false);
  protected readonly copied = signal<string | null>(null);
  protected readonly summaryCopied = signal(false);

  protected readonly detectedText = computed(() => {
    const d = this.agents.detected();
    if (!d) return this.agents.checking() ? t('settings.agentsDetecting') : '';
    const s = (d.ms / 1000).toFixed(1);
    return d.first ? t('diag.detectedLaunch', { s }) : t('diag.detectedAt', { time: fmtTime(d.at), s });
  });

  ngOnInit(): void {
    if (!this.agents.agents().length && !this.agents.checking()) void this.agents.refresh();
    void this.loadPath();
  }

  private async loadPath(): Promise<void> {
    try { this.path.set(await this.backend.pathReport()); } catch { /* The card stays empty. */ }
  }

  protected short(id: keyof typeof AGENT_META): string { return AGENT_META[id].name.replace(/ (Code|CLI)$/, ''); }
  protected time(ms: number): string { return fmtTime(ms, true); }
  protected sourceLabel(s: string): string { return s === 'known' ? t('diag.srcKnown') : s === 'system' ? t('diag.srcSystem') : s; }

  protected async redetect(): Promise<void> {
    await this.agents.refresh();
    await this.loadPath();
  }

  protected toggle(id: keyof BundleParts): void {
    this.picked.update((p) => ({ ...p, [id]: !p[id] }));
  }

  protected async save(): Promise<void> {
    this.busy.set(true);
    const projects = [...new Set(this.runs.runs().map((r) => r.project).filter((p): p is string => !!p))];
    try { await this.diag.export(this.picked(), projects); } finally { this.busy.set(false); }
  }

  protected async copy(cmd: string): Promise<void> {
    await copyText(cmd);
    const a = this.agents.agents().find((x) => AGENT_META[x.id].install === cmd);
    this.copied.set(a?.id ?? null);
    setTimeout(() => this.copied.set(null), 1500);
  }

  /** A few lines to paste into an issue: versions, agents and how the PATH was read. */
  protected async copySummary(): Promise<void> {
    const p = this.path();
    const lines = [
      `TG Studio ${this.version.label() ?? ''}`.trim(),
      ...this.agents.agents().map((a) => `${a.name}: ${a.path ? `${a.version ?? '?'} (${a.headless ? 'native' : 'ACP'})` : 'not found'}`),
      p ? `PATH: ${p.outcome}${p.shell ? ` (${p.shell})` : ''}, ${p.entries.length} dirs, ${(p.millis / 1000).toFixed(1)} s` : '',
    ].filter(Boolean);
    await copyText(lines.join('\n'));
    this.summaryCopied.set(true);
    setTimeout(() => this.summaryCopied.set(false), 1500);
  }
}
