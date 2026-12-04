import { Component, computed, input } from '@angular/core';
import { PlanEntry } from '../../../core/protocol';
import { Run } from '../../../services/runs/run';
import { t, tryT } from '../../../i18n/translate';

export type PlanStep = 'done' | 'now' | 'todo';

/** How a plan entry draws: finished, the one under way, or still to come. */
export function planStep(e: PlanEntry): PlanStep {
  return e.status === 'completed' ? 'done' : e.status === 'in_progress' ? 'now' : 'todo';
}

/** "4 of 6 done" and the share for the bar. */
export function planDone(plan: PlanEntry[]): { done: number; total: number; pct: number } {
  const done = plan.filter((e) => e.status === 'completed').length;
  return { done, total: plan.length, pct: plan.length ? Math.round((done / plan.length) * 100) : 0 };
}

/** The agent's plan inside its message (board `Chat`): a header with progress, one row per step. */
@Component({
  selector: 'tg-plan-card',
  template: `
    @let r = run();
    @let d = done();
    <section class="pc" [attr.aria-label]="t('chat.plan.title')">
      <header class="pc-head">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>
        <b>{{ t('chat.plan.title') }}</b>
        <span class="pc-count">{{ t('chat.plan.doneOf', { done: d.done, total: d.total }) }}</span>
        <span class="pc-bar" role="meter" [attr.aria-label]="t('chat.plan.title')" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="d.pct"><i [style.width.%]="d.pct"></i></span>
      </header>
      <ol class="pc-list">
        @for (e of r.plan; track $index) {
          @let s = step(e);
          <li class="pc-row" [attr.data-step]="s">
            <span class="pc-mark" aria-hidden="true">@if (s === 'done') { <svg viewBox="0 0 24 24" width="11" height="11"><path d="M5 12l5 5L20 7"/></svg> }</span>
            <span class="pc-text">{{ e.content }}</span>
            <span class="sr-only">{{ label(e.status) }}</span>
            @if (s === 'now') { <span class="mono pc-meta">{{ r.permissions.length ? t('chat.plan.needsYou') : t('chat.plan.running') }}</span> }
          </li>
        }
      </ol>
    </section>
  `,
})
export class PlanCard {
  protected readonly t = t;
  readonly run = input.required<Run>();
  protected readonly done = computed(() => planDone(this.run().plan));
  protected readonly step = planStep;
  protected label(status: string): string {
    return tryT(`chat.plan.${status}`) ?? status;
  }
}
