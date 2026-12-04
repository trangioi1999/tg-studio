import { Component, inject } from '@angular/core';
import { UsageByAgent } from './usage-by-agent';
import { UsageChart } from './usage-chart';
import { UsageKpis } from './usage-kpis';
import { UsagePanel } from './usage-panel';
import { UsagePrices } from './usage-prices';
import { UsageRuns } from './usage-runs';
import { UsageConvos } from './usage-convos';
import { UsageState } from './usage.state';
import { t } from '../../i18n/translate';

/** Cài đặt › Sử dụng: the usage ledger: KPIs against the previous period, a daily chart, spend per agent, plan limits and every run. */
@Component({
  selector: 'tg-usage-screen',
  imports: [UsageByAgent, UsageChart, UsageKpis, UsagePanel, UsagePrices, UsageRuns, UsageConvos],
  providers: [UsageState],
  template: `
<section class="set-usage" aria-labelledby="set-usage-h">
  <div class="set-usage-head">
    <div class="pg-title"><h1 id="set-usage-h">{{ t('usage.title') }}</h1><p>{{ t('usage.lead') }}</p></div>
    <span class="spacer"></span>
    <div class="segmented" role="group" [attr.aria-label]="t('usage.range')">
      @for (r of use.ranges; track r) {
        <button [class.active]="use.range() === r" [attr.aria-pressed]="use.range() === r" (click)="use.setRange(r)">{{ use.rangeLabel(r) }}</button>
      }
    </div>
    <button class="btn sm" (click)="use.openPrices()">{{ t('usage.pricesBudget') }}</button>
    <button class="btn sm" [disabled]="!use.rows().length" (click)="use.exportCsv()">{{ t('usage.exportCsv') }}</button>
  </div>
  @if (use.error()) { <p class="error-text" role="alert">{{ use.error() }}</p> }
  @if (use.saved()) { <p class="dim cost-saved ellipsis" role="status">{{ t('usage.saved', { path: use.saved()! }) }}</p> }

  <tg-usage-kpis />

  <div class="cost-grid">
    <tg-usage-chart />

    <div class="cost-side">
      <tg-usage-by-agent />
      <tg-usage-panel />
    </div>
  </div>

  <tg-usage-convos />
  <tg-usage-runs />
  <tg-usage-prices />
</section>
  `,
})
export class UsageScreen {
  protected readonly t = t;
  protected readonly use = inject(UsageState);
}
