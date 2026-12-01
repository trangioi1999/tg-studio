import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { AccountLimits, AgentId, LimitWindow } from '../../core/protocol';
import { AgentsService } from '../../services/agents/agents.service';
import { AGENT_IDS, AGENT_META } from '../../services/agents/agent-meta';
import { RunsService } from '../../services/runs/runs.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { fmtDate, fmtNumber, fmtTime } from '../../shared/utils/format';
import { t, type I18nKey } from '../../i18n/translate';

/** Agents with a known source of plan limits. Gemini has none yet. */
const LIMIT_SOURCES: AgentId[] = ['claude', 'codex', 'kiro'];

/** Plan limits (Claude Pro/Max, Codex, Kiro) as a card in Cài đặt › Sử dụng. */
@Component({
  selector: 'tg-usage-panel',
  host: { class: 'pg-card cost-limits' },
  imports: [AgentAvatar],
  template: `
    <div class="pg-card-head"><h2>{{ t('usage.limits') }}</h2>
      <button class="btn ghost sm" [disabled]="runs.refreshingLimits()" (click)="runs.refreshLimits(true)">{{ runs.refreshingLimits() ? t('usage.reading') : t('common.refresh') }}</button>
    </div>
    <div class="limits">
      @for (l of limits(); track l.agent) {
        <div class="limit-agent">
          <div class="limit-title">
            <tg-agent-avatar [agent]="l.agent" [size]="16" />
            <span>{{ meta[l.agent].name }}</span>
            <span class="spacer"></span>
            <span class="dim" [title]="exact(l.at)">{{ ago(l.at) }}</span>
          </div>
          @for (w of l.windows; track w.id) {
            <div class="limit-row" [attr.data-level]="level(w)">
              <div class="limit-line">
                <span>{{ w.plan ? w.plan + ' · ' : '' }}{{ windowLabel(w.id) }}</span>
                <span class="spacer"></span>
                @if (w.used != null && w.limit != null) { <span class="dim mono">{{ credits(w.used) }} / {{ credits(w.limit) }} credit</span> }
                <strong class="mono">{{ percent(w.utilization) }}</strong>
              </div>
              <div class="meter" role="meter" [attr.aria-label]="windowLabel(w.id)" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="percentValue(w.utilization)">
                <span [style.width.%]="percentValue(w.utilization)"></span>
              </div>
              <div class="dim limit-reset">
                @if (w.status === 'rejected') { <span class="limit-hit">{{ t('usage.limitHit') }}</span> }
                @if (w.resetsAt) { {{ t('usage.resets', { when: resetLabel(w.resetsAt) }) }} }
              </div>
            </div>
          }
        </div>
      }
      @for (m of missing(); track m.agent) {
        <div class="limit-agent">
          <div class="limit-title">
            <tg-agent-avatar [agent]="m.agent" [size]="16" />
            <span>{{ meta[m.agent].name }}</span>
            <span class="spacer"></span>
            <span class="dim">{{ runs.refreshingLimits() ? t('usage.readingLower') : t('usage.noNumber') }}</span>
          </div>
          <p class="dim limit-reset">{{ m.note }}</p>
        </div>
      }
      @if (!limits().length && !missing().length) {
        <p class="dim pad">{{ t('usage.noLimitsA') }} <strong>{{ t('usage.readOnly') }}</strong>{{ t('usage.noLimitsB') }}</p>
      }
    </div>
    <p class="dim cost-limits-note">{{ t('usage.limitsNote') }}</p>
  `,
})
export class UsagePanel implements OnDestroy {
  protected readonly t = t;
  protected readonly runs = inject(RunsService);
  private readonly agents = inject(AgentsService);
  protected readonly meta = AGENT_META;

  /** Re-render "x phút trước" once a minute. */
  private readonly now = signal(Date.now());
  private readonly timer = setInterval(() => this.now.set(Date.now()), 60_000);
  protected readonly limits = computed(() =>
    AGENT_IDS.map((a) => this.runs.limits()[a]).filter((l): l is AccountLimits => !!l && l.windows.length > 0));
  /** Installed agents with a known source of limits but no number yet: say so, with the last error. */
  protected readonly missing = computed(() => {
    const installed = new Set<AgentId>(this.agents.agents().filter((a) => a.path).map((a) => a.id));
    return LIMIT_SOURCES.filter((a) => installed.has(a) && !this.runs.limits()[a]?.windows.length).map((agent) => {
      const error = this.runs.limitErrors()[agent];
      const fallback = agent === 'claude' ? t('usage.claudeNoLimits') : agent === 'kiro' ? t('usage.kiroNoLimits') : t('usage.afterFirstRun');
      return { agent, note: error ? t('usage.lastReadFailed', { error }) : fallback };
    });
  });

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }

  protected credits(n: number): string {
    return fmtNumber(n, { maximumFractionDigits: 2 });
  }

  protected windowLabel(id: string): string {
    const key = WINDOW_LABELS[id];
    return key ? t(key) : id.replace(/_/g, ' ');
  }

  protected percentValue(u: number): number {
    return Math.max(0, Math.min(100, Math.round(u * 100)));
  }

  protected percent(u: number): string {
    return `${Math.round(u * 100)}%`;
  }

  protected level(w: LimitWindow): 'ok' | 'warn' | 'hit' {
    if (w.status === 'rejected' || w.utilization >= 1) return 'hit';
    return w.status === 'allowed_warning' || w.utilization >= 0.8 ? 'warn' : 'ok';
  }

  protected resetLabel(ms: number): string {
    const sameDay = new Date(ms).toDateString() === new Date(this.now()).toDateString();
    const time = fmtTime(ms);
    if (sameDay) return t('usage.at', { time });
    return `${fmtDate(ms, { weekday: 'long', day: 'numeric', month: 'numeric' })} ${time}`;
  }

  protected ago(at: number): string {
    const minutes = Math.floor((this.now() - at) / 60_000);
    if (minutes < 1) return t('usage.justUpdated');
    if (minutes < 60) return t('usage.minutesAgo', { n: minutes });
    const hours = Math.floor(minutes / 60);
    return hours < 24 ? t('usage.hoursAgo', { n: hours }) : t('usage.daysAgo', { n: Math.floor(hours / 24) });
  }

  protected exact(at: number): string {
    return fmtDate(at, { dateStyle: 'short', timeStyle: 'short' });
  }
}

const WINDOW_LABELS: Record<string, I18nKey> = {
  five_hour: 'usage.win.fiveHour',
  seven_day: 'usage.win.sevenDay',
  seven_day_opus: 'usage.win.sevenDayOpus',
  seven_day_sonnet: 'usage.win.sevenDaySonnet',
  monthly: 'usage.win.monthly',
  bonus: 'usage.win.bonus',
};
