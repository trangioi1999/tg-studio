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
      <div class="cost-ring-wrap">
        <svg class="cost-ring" viewBox="0 0 36 36" role="meter" [attr.aria-label]="t('usage.todayMeter')" aria-valuemin="0" [attr.aria-valuemax]="limit" [attr.aria-valuenow]="use.budget.todayCost()">
          <circle cx="18" cy="18" r="15" class="ring-bg" />
          <circle cx="18" cy="18" r="15" class="ring-fg" [attr.stroke-dasharray]="use.ringDash(limit)" transform="rotate(-90 18 18)" />
        </svg>
        <div>
          <strong class="cost-v">{{ use.usd(use.budget.todayCost()) }}</strong>
          <div class="dim cost-delta">{{ t('usage.ofDailyBudget', { limit: use.usd(limit) }) }}</div>
          <div class="cost-left">{{ use.todayLeft(limit) }}</div>
        </div>
      </div>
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
