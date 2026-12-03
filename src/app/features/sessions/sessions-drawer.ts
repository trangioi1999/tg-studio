import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { ResourceReport } from '../../core/protocol';
import { AGENT_META } from '../../services/agents/agent-meta';
import { RunsService } from '../../services/runs/runs.service';
import { TerminalsService } from '../../services/app/terminals.service';
import { UiService } from '../../services/app/ui.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { errorText } from '../../shared/utils/errors';
import { fmtBytes, fmtCpu, fmtDuration } from '../../shared/utils/format';
import { t } from '../../i18n/translate';
import { IDLE_CHOICES, SessionRow, rootPids, sessionGroups } from './sessions';

const REFRESH_MS = 5_000;

/**
 * Running sessions (board Sessions): every agent CLI the app keeps open, what it costs in CPU and memory,
 * and a way to close the idle ones. Closing is safe: the next message reopens the session from history.
 */
@Component({
  selector: 'tg-sessions',
  imports: [AgentAvatar],
  template: `
@if (ui.sessionsOpen()) {
  <div class="ss-scrim" (click)="close()" aria-hidden="true"></div>
  <aside #panel class="ss sheet" role="dialog" aria-modal="true" aria-labelledby="ss-h" tabindex="-1" (keydown.escape)="close()">
    <header class="ss-head">
      <div>
        <h2 id="ss-h">{{ t('sessions.title') }}</h2>
        @if (report(); as r) { <p class="dim mono">{{ t('sessions.summary', { n: procCount(), cpu: cpu(r.cpu), memory: bytes(r.memory) }) }}</p> }
      </div>
      <button class="icon-btn" [attr.aria-label]="t('common.close')" (click)="close()"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
    </header>
    <p class="ss-note"><img src="mascot/tegi/head.webp" alt="" aria-hidden="true" />{{ t('sessions.note') }}</p>
    @if (error(); as e) { <p class="error-text ss-pad" role="alert">{{ e }}</p> }
    <div class="ss-body">
      @for (g of shownGroups(); track g.id) {
        <section class="ss-group" [attr.aria-labelledby]="'ss-g-' + g.id">
          <h3 [id]="'ss-g-' + g.id">{{ t(g.title) }} <span class="dim">{{ g.rows.length }}</span>@if (g.hint) {<span class="ss-hint dim">{{ t(g.hint) }}</span>}</h3>
          @for (r of g.rows; track r.key) {
            <div class="ss-row" [attr.data-kind]="r.kind">
              @if (r.agent) { <tg-agent-avatar [agent]="r.agent" [size]="22" /> } @else { <span class="ss-mark" aria-hidden="true">{{ r.kind === 'terminal' ? '>_' : '◌' }}</span> }
              <span class="ss-main">
                <span class="ss-title ellipsis" [title]="r.title">{{ rowTitle(r) }}</span>
                <span class="ss-sub dim ellipsis" [class.ss-soon]="soon(r)">{{ rowStatus(r) }}</span>
              </span>
              <span class="ss-num mono">{{ r.cpu === null ? '—' : cpu(r.cpu) }}</span>
              <span class="ss-num mono">{{ r.memory === null ? '—' : bytes(r.memory) }}</span>
              <button class="btn sm" [class.ss-stop]="r.kind === 'working'" [disabled]="busy()" (click)="end(r)">{{ r.kind === 'working' ? t('common.stop') : t('common.close') }}</button>
            </div>
          }
        </section>
      } @empty {
        <p class="dim ss-pad">{{ t('sessions.empty') }}</p>
      }
    </div>
    <footer class="ss-foot">
      <span class="ss-limit">
        <span class="dim">{{ t('sessions.idleAfter') }}</span>
        <span class="segmented" role="radiogroup" [attr.aria-label]="t('sessions.idleAfter')">
          @for (m of choices; track m) {
            <button role="radio" [class.active]="idleMinutes() === m" [attr.aria-checked]="idleMinutes() === m" [disabled]="busy()" (click)="setIdle(m)">{{ choiceLabel(m) }}</button>
          }
        </span>
      </span>
      <span class="spacer"></span>
      <button class="btn sm" [disabled]="busy() || !groups().idle.length" (click)="closeIdle()">{{ t('sessions.closeIdle', { n: groups().idle.length }) }}</button>
    </footer>
  </aside>
}
  `,
})
export class SessionsDrawer {
  protected readonly t = t;
  protected readonly ui = inject(UiService);
  private readonly runs = inject(RunsService);
  private readonly backend = inject(AgentBackend);
  private readonly terminals = inject(TerminalsService);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  protected readonly report = signal<ResourceReport | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly idleMinutes = signal<number>(30);
  protected readonly choices = IDLE_CHOICES;
  protected readonly bytes = fmtBytes;
  protected readonly cpu = fmtCpu;
  protected readonly groups = computed(() => sessionGroups(this.runs.runs(), this.report(), this.runs.now(), this.idleMinutes() ? this.idleMinutes() * 60_000 : null));
  protected readonly shownGroups = computed(() => {
    const g = this.groups();
    return ([
      { id: 'working', title: 'sessions.working', hint: 'sessions.workingHint', rows: g.working },
      { id: 'idle', title: 'sessions.idle', hint: 'sessions.idleHint', rows: g.idle },
      { id: 'warm', title: 'sessions.warm', hint: 'sessions.warmHint', rows: g.warm },
      { id: 'terminal', title: 'sessions.terminals', hint: null, rows: g.terminal },
    ] as const).filter((x) => x.rows.length);
  });
  protected readonly procCount = computed(() => (this.report()?.groups ?? []).filter((g) => g.kind !== 'app').reduce((n, g) => n + g.processes.length, 0));

  constructor() {
    let timer: ReturnType<typeof setInterval> | undefined;
    effect((onCleanup) => {
      if (!this.ui.sessionsOpen()) return;
      void this.refresh();
      this.backend.getIdleLimit().then((m) => this.idleMinutes.set(m)).catch(() => undefined);
      timer = setInterval(() => void this.refresh(), REFRESH_MS);
      queueMicrotask(() => this.panel()?.nativeElement.focus());
      onCleanup(() => clearInterval(timer));
    });
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected close(): void {
    this.ui.sessionsOpen.set(false);
  }

  protected choiceLabel(m: number): string {
    if (m === 0) return t('sessions.never');
    return m >= 60 ? t('sessions.hours', { n: m / 60 }) : t('sessions.minutes', { n: m });
  }

  protected async setIdle(m: number): Promise<void> {
    await this.act(async () => { this.idleMinutes.set(await this.backend.setIdleLimit(m)); });
  }

  protected rowTitle(r: SessionRow): string {
    if (r.kind === 'warm') return t('sessions.warmRow');
    return r.title;
  }

  protected rowStatus(r: SessionRow): string {
    const procs = t('shell.resProcs', { n: r.processes });
    const now = this.runs.now();
    if (r.kind === 'working') {
      const state = r.needsYou ? t('sessions.needsYou') : t('sessions.running', { time: fmtDuration(Math.max(0, now - r.since)) });
      return `${r.agent ? AGENT_META[r.agent].name + ' · ' : ''}${procs} · ${state}`;
    }
    if (r.kind === 'idle') {
      const left = Math.max(0, (r.closesAt ?? now) - now);
      const idle = fmtDuration(Math.max(0, now - r.since));
      return r.closesAt === null ? t('sessions.idleOnly', { idle }) : t('sessions.idleFor', { idle, left: fmtDuration(left) });
    }
    if (r.kind === 'warm') return t('sessions.warmSub', { procs });
    return t('sessions.terminalSub', { procs });
  }

  /** Under five minutes before the core closes it: worth a glance. */
  protected soon(r: SessionRow): boolean {
    return r.closesAt !== null && r.closesAt - this.runs.now() < 5 * 60_000;
  }

  protected async end(r: SessionRow): Promise<void> {
    await this.act(async () => {
      if ((r.kind === 'working' || r.kind === 'idle') && r.runId) await this.runs.stop(r.runId);
      else if (r.kind === 'terminal' && r.runId) await this.terminals.close(r.runId);
      else {
        const g = this.report()?.groups.filter((x) => x.kind === 'warm')[Number(r.key.split(':')[1])];
        if (g) for (const pid of rootPids(g)) await this.backend.killProcess(pid);
      }
    });
  }

  protected async closeIdle(): Promise<void> {
    await this.act(async () => {
      for (const r of this.groups().idle) if (r.runId) await this.runs.stop(r.runId);
    });
  }

  private async act(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await work();
      this.error.set(null);
      await this.refresh();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  private async refresh(): Promise<void> {
    try {
      this.report.set(await this.backend.resourceUsage());
    } catch (e) {
      this.error.set(errorText(e));
    }
  }
}
