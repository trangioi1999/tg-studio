import { Component, inject } from '@angular/core';
import { UsageState } from './usage.state';
import { t } from '../../i18n/translate';

/** Totals of the range against the period before, and today against the daily budget. */
@Component({
  selector: 'tg-usage-kpis',
  imports: [],
  template: `
<section class="cost-kpis" [attr.aria-label]="t('usage.overview')">
  <div class="pg-card cost-kpi cost-hero">
    <span class="cost-k">{{ t('usage.totalCost', { n: use.days() }) }}</span>
    <strong class="cost-v">{{ use.usd(use.totals().cost) }}</strong>
    @if (use.costChange(); as c) {
      <span class="cost-delta" [attr.data-dir]="c.pct >= 0 ? 'up' : 'down'">{{ c.pct >= 0 ? '▲' : '▼' }} {{ use.pctText(c.pct) }} {{ t('usage.vsPrev', { n: use.days() }) }} <span class="faint">({{ use.usd(c.prev) }})</span></span>
    } @else if (use.totals().unpriced) {
      <span class="dim cost-delta">{{ t('usage.unpricedRuns', { n: use.totals().unpriced }) }}</span>
    } @else {
      <span class="dim cost-delta">{{ t('usage.noPrev') }}</span>
    }
  </div>
  <div class="pg-card cost-kpi">
    <span class="cost-k">{{ t('usage.tokens') }}</span>
    <strong class="cost-v">{{ use.tok(use.totals().tokens) }}</strong>
    @if (use.tokenSplit().length > 1) {
      <span class="cost-mix" aria-hidden="true">@for (a of use.tokenSplit(); track a.agent) {<i [style.flex-grow]="a.tokens" [style.background]="use.meta[a.agent].chart"></i>}</span>
    }
    <span class="dim cost-delta">{{ t('usage.cacheRead', { pct: use.cachePct() }) }}</span>
  </div>
  <div class="pg-card cost-kpi">
    <span class="cost-k">{{ t('usage.runs') }}</span>
    <strong class="cost-v">{{ use.rows().length }}</strong>
    <span class="dim cost-delta">{{ t('usage.avgPerRun', { cost: use.usd(use.totals().runs ? use.totals().cost / use.totals().runs : null) }) }}</span>
  </div>
  <div class="pg-card cost-kpi" [attr.data-level]="use.budget.dailyLevel()">
    <span class="cost-k">{{ t('usage.today') }}</span>
    @if (use.budget.budgets().daily; as limit) {
      <strong class="cost-v">{{ use.usd(use.budget.todayCost()) }}</strong>
      <span class="cost-bar" role="meter" [attr.aria-label]="t('usage.todayMeter')" aria-valuemin="0" [attr.aria-valuemax]="limit" [attr.aria-valuenow]="use.budget.todayCost()"><i [style.width.%]="use.budgetPct(limit)"></i></span>
      <span class="dim cost-delta">{{ t('usage.ofDailyBudget', { limit: use.usd(limit) }) }} · <span class="cost-left">{{ use.todayLeft(limit) }}</span></span>
    } @else {
      <strong class="cost-v">{{ use.usd(use.budget.todayCost()) }}</strong>
      <button class="link cost-delta" (click)="use.openPrices()">{{ t('usage.setDailyBudget') }}</button>
    }
  </div>
</section>
  `,
})
export class UsageKpis {
  protected readonly t = t;
  protected readonly use = inject(UsageState);
}
