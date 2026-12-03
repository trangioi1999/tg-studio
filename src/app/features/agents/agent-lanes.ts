import { Component, computed, inject, signal } from '@angular/core';
import { AgentId } from '../../core/protocol';
import { AGENT_META } from '../../services/agents/agent-meta';
import { UiService } from '../../services/app/ui.service';
import { RunsService } from '../../services/runs/runs.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { Mascot, MascotPose } from '../../shared/ui/mascot';
import { withoutAttachments } from '../../shared/utils/attachments';
import { fmtDuration } from '../../shared/utils/format';
import { Lane, laneRows, Seg } from './lanes';
import { t } from '../../i18n/translate';

/** Log lines drawn in an open lane; the big window has the rest. */
const LOG_TAIL = 200;

/** The colour family of a lane's state word. */
function stateKind(p: MascotPose): string {
  if (p === 'waiting') return 'wait';
  if (p === 'success' || p === 'idle') return 'done';
  if (p === 'error') return 'fail';
  if (p === 'sleep') return 'sleep';
  return 'run';
}

/**
 * The side panel's Agent tab: one lane per run of the open conversation on one shared time axis,
 * children indented under the run that started them. A lane's head opens its own log in place;
 * "Mở to" opens the agent's big window.
 */
@Component({
  selector: 'tg-agent-lanes',
  imports: [AgentAvatar, Mascot],
  template: `
    @if (rows().lanes.length) {
      <div class="ln-axis" aria-hidden="true">
        @for (tick of ticks(); track $index) { <span>{{ tick }}</span> }
      </div>
      <div class="ln-body" role="list" [attr.aria-label]="t('conversation.lanes')">
        @for (l of rows().lanes; track l.runId) {
          <article class="ln-lane" role="listitem" [class.ln-child]="l.depth === 1" [class.ln-open]="opened().has(l.runId)"
            [attr.data-run]="l.runId" [attr.data-s]="stateKind(l.state)">
            <div class="ln-head">
              <button class="ln-top" type="button" [attr.aria-expanded]="opened().has(l.runId)" [attr.aria-controls]="'ln-log-' + l.runId"
                (click)="toggle(l.runId)">
                <tg-mascot [pose]="l.state" [size]="48" />
                <span class="ln-id">
                  <span class="ln-name"><tg-agent-avatar [agent]="l.agent" [size]="14" />{{ name(l.agent) }}</span>
                  <span class="ln-task">@if (l.sub) {<span class="ln-sub">subagent</span> }{{ task(l) }}</span>
                </span>
                <span class="ln-state" [attr.data-s]="stateKind(l.state)">
                  <b>{{ label(l) }}</b>
                  <span class="mono">{{ elapsed(l.runId) }}</span>
                </span>
                <svg class="ln-chev" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" /></svg>
              </button>
              <button class="ln-big btn sm" type="button" [attr.aria-label]="t('conversation.expandNamed', { name: name(l.agent) })" [title]="t('conversation.expandTitle')"
                (click)="ui.openAgentWindow(l.runId, $any($event.currentTarget))">{{ t('conversation.expand') }}</button>
            </div>
            @if (opened().has(l.runId)) {
              <div class="ln-log" [id]="'ln-log-' + l.runId" role="log">
                @for (line of tail(l.log); track $index) { <div>{{ line }}</div> } @empty { <div class="dim">{{ t('conversation.lanesEmptyLog') }}</div> }
              </div>
            } @else {
              <div class="ln-now">{{ l.now || ' ' }}</div>
            }
            <div class="ln-track" aria-hidden="true">
              @for (s of l.segs; track $index) {
                <i [attr.data-k]="s.kind" [style.left.%]="left(s)" [style.width.%]="width(s)"></i>
              }
            </div>
          </article>
        }
      </div>
      <div class="ln-legend" [attr.aria-label]="t('conversation.legend')">
        <span><i data-k="read"></i>{{ t('conversation.legendRead') }}</span>
        <span><i data-k="edit"></i>{{ t('conversation.legendEdit') }}</span>
        <span><i data-k="exec"></i>{{ t('conversation.legendExec') }}</span>
        <span><i data-k="wait"></i>{{ t('conversation.statusNeedsYou') }}</span>
      </div>
    } @else {
      <div class="ln-empty">
        <tg-mascot pose="sleep" [size]="96" />
        <p>{{ t('conversation.lanesEmpty') }}</p>
      </div>
    }
  `,
})
export class AgentLanes {
  private readonly runs = inject(RunsService);
  protected readonly ui = inject(UiService);
  protected readonly stateKind = stateKind;
  protected readonly t = t;
  protected readonly opened = signal<ReadonlySet<string>>(new Set());

  readonly rows = computed(() => {
    const thread = this.runs.selected()?.thread;
    const now = this.runs.now();
    return thread ? laneRows(this.runs.runs(), thread, now, this.runs.lastEvent()) : { lanes: [] as Lane[], from: now, to: now };
  });
  private readonly span = computed(() => Math.max(1, this.rows().to - this.rows().from));
  private readonly byId = computed(() => new Map(this.runs.runs().map((r) => [r.id, r])));

  /** 0 s … N s along the top, the same scale every track uses. */
  protected readonly ticks = computed(() => [0, 1 / 3, 2 / 3, 1].map((f) => fmtDuration(f * this.span())));

  protected toggle(id: string): void {
    this.opened.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected left(s: Seg): number {
    return Math.max(0, ((s.at - this.rows().from) / this.span()) * 100);
  }

  /** At least a sliver, so a one-off read still shows. */
  protected width(s: Seg): number {
    const end = s.end ?? this.rows().to;
    return Math.max(0, Math.min(100 - this.left(s), Math.max(0.6, ((end - s.at) / this.span()) * 100)));
  }

  protected name(a: AgentId): string {
    return AGENT_META[a].name;
  }

  protected task(l: Lane): string {
    const first = withoutAttachments(l.task).split('\n')[0].trim();
    return first || (l.sub ? '' : '—');
  }

  protected label(l: Lane): string {
    return l.label;
  }

  protected elapsed(id: string): string {
    const r = this.byId().get(id);
    return r ? fmtDuration((r.endedAt ?? this.runs.now()) - r.startedAt) : '';
  }

  protected tail(log: string[]): string[] {
    return log.length > LOG_TAIL ? log.slice(-LOG_TAIL) : log;
  }
}
