import { Component, inject } from '@angular/core';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { UsageState } from '../usage/usage.state';
import { t } from '../../i18n/translate';

/** Cài đặt > Ngân sách và giá: budgets, and prices from a date on. */
@Component({
  selector: 'tg-price-settings',
  imports: [AgentAvatar],
  providers: [UsageState],
  template: `
<div class="set-section">
  @if (use.error()) { <p class="error-text" role="alert">{{ use.error() }}</p> }
  @if (use.saved()) { <p class="dim ellipsis" role="status">{{ t('usage.saved', { path: use.saved()! }) }}</p> }

  <section class="pg-card set-card" aria-labelledby="set-budget-h">
    <div class="pg-card-head"><h2 id="set-budget-h">{{ t('usage.budget') }}</h2></div>
    <div class="set-card-body">
      <div class="cost-two">
        <label class="field"><span>{{ t('usage.perTask') }}</span><input type="number" min="0" step="0.5" [value]="use.budget.budgets().perTask ?? ''" (input)="use.draftTask.set($any($event.target).value)" [placeholder]="t('usage.unlimited')" /></label>
        <label class="field"><span>{{ t('usage.perDay') }}</span><input type="number" min="0" step="1" [value]="use.budget.budgets().daily ?? ''" (input)="use.draftDaily.set($any($event.target).value)" [placeholder]="t('usage.unlimited')" /></label>
      </div>
      <div class="row-end"><button class="btn primary sm" [disabled]="use.busy()" (click)="use.saveBudgets()">{{ t('usage.saveBudget') }}</button></div>
      <p class="dim form-note">{{ t('usage.budgetNote') }}</p>
    </div>
  </section>

  <section class="pg-card set-card" aria-labelledby="set-price-h">
    <div class="pg-card-head"><h2 id="set-price-h">{{ t('usage.priceTable') }}</h2></div>
    <div class="set-card-body">
      @for (a of use.agentIds; track a) {
        <div class="price-row">
          <div class="price-title"><tg-agent-avatar [agent]="a" [size]="14" />{{ use.meta[a].name }}
            <span class="spacer"></span>
            @if (use.current(a); as p) { <span class="dim">{{ t('usage.since', { date: use.date(p.fromMs) }) }}</span> }
          </div>
          @if (a === 'claude') { <p class="dim form-note">{{ t('usage.claudeReports') }}</p> }
          <div class="price-inputs">
            <label class="field"><span>Input</span><input type="number" min="0" step="0.01" [value]="use.current(a)?.input ?? ''" (input)="use.draft(a, 'input', $any($event.target).value)" /></label>
            <label class="field"><span>Cache</span><input type="number" min="0" step="0.01" [value]="use.current(a)?.cachedInput ?? ''" (input)="use.draft(a, 'cachedInput', $any($event.target).value)" /></label>
            <label class="field"><span>Output</span><input type="number" min="0" step="0.01" [value]="use.current(a)?.output ?? ''" (input)="use.draft(a, 'output', $any($event.target).value)" /></label>
            <button class="btn ghost sm" [disabled]="use.busy() || !use.drafts()[a]" (click)="use.savePrice(a)">{{ t('usage.apply') }}</button>
          </div>
        </div>
      }
      <label class="check-line"><input type="checkbox" [checked]="use.backfill()" (change)="use.backfill.set($any($event.target).checked)" /> {{ t('usage.backfill') }}</label>
      <p class="dim form-note">{{ t('usage.priceNote') }}</p>
    </div>
  </section>
</div>
  `,
})
export class PriceSettings {
  protected readonly t = t;
  protected readonly use = inject(UsageState);
}
