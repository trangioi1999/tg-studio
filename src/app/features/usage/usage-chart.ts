import { Component, computed, inject } from '@angular/core';
import type { AgentId } from '../../core/protocol';
import { UsageState } from './usage.state';
import { t } from '../../i18n/translate';

/** Cost or tokens per day; a day picked filters the runs below. */
@Component({
  selector: 'tg-usage-chart',
  imports: [],
  template: `
<section class="pg-card cost-chart-card" [attr.aria-label]="t('usage.chartAria')">
  <div class="pg-card-head">
    <h2>{{ t('usage.byDay') }}</h2>
    @if (use.agent(); as a) { <span class="dim">{{ t('usage.onlyAgent', { agent: use.meta[a].name }) }}</span> }
    @if (use.day() !== null) { <span class="dim">{{ t('usage.clickBarAgain') }}</span> }
    <span class="spacer"></span>
    <div class="segmented" role="group" [attr.aria-label]="t('usage.unit')">
      <button [class.active]="use.measure() === 'cost'" [attr.aria-pressed]="use.measure() === 'cost'" (click)="use.measure.set('cost')">{{ t('usage.cost') }}</button>
      <button [class.active]="use.measure() === 'tokens'" [attr.aria-pressed]="use.measure() === 'tokens'" (click)="use.measure.set('tokens')">{{ t('usage.tokens') }}</button>
    </div>
  </div>
  @if (use.chart().max > 0) {
    <div class="chart cost-chart" role="img" [attr.aria-label]="use.chartLabel()">
      <div class="chart-grid" aria-hidden="true">
        @for (tick of use.chart().ticks; track tick.value) {
          <div class="tick" [style.bottom.%]="tick.pct"><span class="mono">{{ tick.label }}</span></div>
        }
        @if (use.chart().budget; as b) {
          <div class="cost-budget-line" [style.bottom.%]="b.pct"><span>{{ t('usage.dailyBudget', { amount: use.usd(b.value) }) }}</span></div>
        }
      </div>
      <div class="bars">
        @for (d of use.chart().days; track d.start; let i = $index) {
          <div class="day" tabindex="0" role="button" [class.today]="d.start === use.today()" [class.sel]="d.start === use.day()"
               [attr.aria-pressed]="d.start === use.day()" [attr.aria-label]="use.dayLabel(d)"
               (mouseenter)="use.hover.set(i)" (mouseleave)="use.hover.set(null)" (focus)="use.hover.set(i)" (blur)="use.hover.set(null)"
               (click)="use.toggleDay(d.start)" (keydown.enter)="use.toggleDay(d.start)" (keydown.space)="$event.preventDefault(); use.toggleDay(d.start)">
            <div class="stack" [style.height.%]="(d.total / use.chart().max) * 100">
              @for (s of d.segments; track s.agent) {
                <span class="seg" [style.flex-grow]="s.pct" [style.background]="segColor(d.start, s.agent)"></span>
              }
            </div>
            @if (use.hover() === i) {
              <div class="tip" role="tooltip" [class.flip]="i > use.chart().days.length * 0.66">
                <strong>{{ d.label }} <span class="dim">· {{ t('usage.nRuns', { n: d.runs }) }}</span></strong>
                @for (s of d.segments; track s.agent) {
                  <div class="tip-row"><i [style.background]="use.meta[s.agent].chart"></i>{{ use.meta[s.agent].name }}<span class="spacer"></span><span class="mono">{{ use.fmt(s.value) }}</span></div>
                }
                <div class="tip-row tip-total">{{ t('usage.total') }}<span class="spacer"></span><span class="mono">{{ use.fmt(d.total) }}</span></div>
                <span class="faint cost-tip-hint">{{ t('usage.clickToFilterDay') }}</span>
              </div>
            }
          </div>
        }
      </div>
      <div class="x-labels" aria-hidden="true">
        @for (d of use.chart().days; track d.start; let i = $index) {
          <span [class.cost-x-today]="d.start === use.today()">{{ i % use.labelEvery() === 0 || i === use.chart().days.length - 1 ? d.label : '' }}</span>
        }
      </div>
    </div>
  } @else {
    <p class="dim pad">{{ use.measure() === 'cost' ? t('usage.noCost') : t('usage.noRuns') }}</p>
  }
</section>
  `,
})
export class UsageChart {
  protected readonly t = t;
  protected readonly use = inject(UsageState);
  /** More than one agent spent in the range: only then do bars need the agents' colours. */
  private readonly multi = computed(() => {
    const seen = new Set(this.use.chart().days.flatMap((d) => d.segments.filter((s) => s.value > 0).map((s) => s.agent)));
    return seen.size > 1;
  });

  /** Neutral bars; today and the picked day carry the agent's colour so they stand out. */
  protected segColor(day: number, agent: AgentId): string {
    const lit = this.multi() || day === this.use.today() || day === this.use.day();
    return lit ? this.use.meta[agent].chart : 'var(--line-hover)';
  }
}
