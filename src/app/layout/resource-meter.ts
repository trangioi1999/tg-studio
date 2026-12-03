import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { AgentAvatar } from '../shared/ui/agent-avatar';
import { AgentBackend } from '../core/backend';
import { fmtBytes, fmtCpu } from '../shared/utils/format';
import { ResourceReport, UsageGroup } from '../core/protocol';
import { resourceRows } from '../services/app/resources';
import { RunsService } from '../services/runs/runs.service';
import { errorText } from '../shared/utils/errors';
import { t } from '../i18n/translate';

/** Every 5 s while the window is visible, every 15 s while it is hidden. */
const VISIBLE_MS = 5_000;
const HIDDEN_MS = 15_000;
const SPARK_POINTS = 12;

/** Polyline points across a 44×16 box; scaled to the busiest reading, flat while nothing is known. */
export function sparkPoints(values: number[]): string {
  if (!values.length) return '0,14 44,14';
  const max = Math.max(...values, 1);
  const pts = values.length === 1 ? [values[0], values[0]] : values;
  const step = 44 / (pts.length - 1);
  return pts.map((v, i) => `${Math.round(i * step * 10) / 10},${Math.round((14 - (v / max) * 12) * 10) / 10}`).join(' ');
}

/** Status bar: memory and CPU of the app and its agents, with a breakdown to free memory. */
@Component({
  selector: 'tg-resource-meter',
  imports: [AgentAvatar],
  template: `
    <span class="res-anchor">
      <button class="res-btn" [class.open]="open()" [attr.aria-expanded]="open()" aria-haspopup="dialog"
        [title]="t('shell.resTitle')" [attr.aria-label]="report() ? t('shell.resChip', { cpu: cpu(report()!.cpu), memory: bytes(report()!.memory) }) : t('shell.resTitle')" (click)="toggle()">
        <svg class="res-spark" width="44" height="16" viewBox="0 0 44 16" aria-hidden="true"><polyline [attr.points]="spark()" /></svg>
        @if (report(); as r) {
          <span>CPU <b>{{ cpu(r.cpu) }}</b></span><span class="res-sep" aria-hidden="true"></span><span>RAM <b>{{ bytes(r.memory) }}</b></span>
        } @else { <span>CPU …</span> }
      </button>
      @if (open()) {
        <div class="res-backdrop" (click)="open.set(false)"></div>
        <div class="res-pop" role="dialog" [attr.aria-label]="t('shell.resInUse')" (keydown.escape)="open.set(false)">
          <div class="res-head">
            <strong>{{ t('shell.resInUse') }}</strong>
            @if (report(); as r) { <span class="dim">{{ t('shell.resSummary', { memory: bytes(r.memory), cpu: cpu(r.cpu), cores: r.cores }) }}</span> }
          </div>
          @if (error()) { <p class="err res-note">{{ t('shell.resFailed', { error: error()! }) }}</p> }
          @for (row of rows(); track row.key) {
            <div class="res-row">
              @if (row.agent) { <tg-agent-avatar [agent]="row.agent" [size]="16" /> } @else { <span class="res-mark" aria-hidden="true">TG</span> }
              <span class="res-name ellipsis" [title]="row.detail">{{ row.label }}<span class="dim"> · {{ row.detail }}</span></span>
              <span class="res-num mono">{{ bytes(row.group.memory) }}</span>
              <span class="res-num mono">{{ cpu(row.group.cpu) }}</span>
              @if (row.stop) {
                <button class="btn ghost sm" [disabled]="busy()" (click)="stop(row.group)" [title]="row.stopTitle">{{ t('common.stop') }}</button>
              } @else { <span class="res-gap"></span> }
            </div>
          }
          <p class="dim res-note">
            {{ t('shell.resNote') }}
            @if (report() && !report()!.webview) { {{ t('shell.resNoWebview') }} }
          </p>
        </div>
      }
    </span>
  `,
})
export class ResourceMeter {
  private readonly backend = inject(AgentBackend);
  private readonly runs = inject(RunsService);
  protected readonly report = signal<ResourceReport | null>(null);
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly bytes = fmtBytes;
  protected readonly cpu = fmtCpu;
  protected readonly t = t;

  protected readonly rows = computed(() => resourceRows(this.report(), this.runs.runs()));
  /** The last CPU readings, oldest first, for the chip's line (board `TopBar`). */
  private readonly history = signal<number[]>([]);
  protected readonly spark = computed(() => sparkPoints(this.history()));

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const loop = async () => {
      await this.refresh();
      if (!stopped) timer = setTimeout(loop, document.hidden ? HIDDEN_MS : VISIBLE_MS);
    };
    void loop();
    inject(DestroyRef).onDestroy(() => {
      stopped = true;
      clearTimeout(timer);
    });
  }

  protected toggle(): void {
    this.open.set(!this.open());
    if (this.open()) void this.refresh();
  }

  async refresh(): Promise<void> {
    try {
      const r = await this.backend.resourceUsage();
      this.report.set(r);
      this.history.update((h) => [...h, r.cpu].slice(-SPARK_POINTS));
      this.error.set(null);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  protected async stop(group: UsageGroup): Promise<void> {
    this.busy.set(true);
    try {
      if (group.kind === 'run' && group.runId) await this.runs.stop(group.runId);
      else for (const p of group.processes.filter((x) => !group.processes.some((y) => y.pid === x.parent))) await this.backend.killProcess(p.pid);
      await this.refresh();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
