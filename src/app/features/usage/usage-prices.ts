import { Component, inject } from '@angular/core';
import { UsageState } from './usage.state';
import { t } from '../../i18n/translate';

/** The summary card of prices and budgets; it opens Cài đặt > Ngân sách và giá. */
@Component({
  selector: 'tg-usage-prices',
  imports: [],
  template: `
<button class="pg-card cost-settings" (click)="use.openPrices()" [attr.aria-label]="t('usage.openPrices')">
  <span class="pg-card-head"><h2>{{ t('usage.pricesBudget') }}</h2><span class="dim">{{ t('usage.clickToEdit') }}</span></span>
  <span class="cost-minis">
    <span class="cost-mini"><span class="faint">{{ t('usage.budget') }}</span>{{ use.budgetSummary() }}</span>
    @for (a of use.agentIds; track a) {
      <span class="cost-mini">
        <span class="faint">{{ use.meta[a].name }}@if (use.current(a); as p) { · {{ t('usage.since', { date: use.shortDate(p.fromMs) }) }} }</span>
        @if (use.current(a); as p) { <span class="mono">{{ use.priceText(p.input) }} · {{ use.priceText(p.cachedInput) }} · {{ use.priceText(p.output) }}</span> }
        @else if (a === 'claude') { {{ t('usage.cliReports') }} }
        @else if (use.unpricedBy()[a]; as n) { <span class="cost-warn">{{ t('usage.unpricedN', { n: n }) }}</span> }
        @else { <span class="dim">{{ t('usage.unpriced') }}</span> }
      </span>
    }
  </span>
</button>
  `,
})
export class UsagePrices {
  protected readonly t = t;
  protected readonly use = inject(UsageState);
}
