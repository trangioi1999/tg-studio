import { Component, inject } from '@angular/core';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { UsageState } from './usage.state';
import { t } from '../../i18n/translate';

/** Every run of the range: search, sort, pages, CSV. */
@Component({
  selector: 'tg-usage-runs',
  imports: [AgentAvatar],
  template: `
<section class="pg-card" id="usage-runs" [attr.aria-label]="t('usage.runsTitle')">
  <div class="cost-table-tools">
    <h2>{{ t('usage.runsTitle') }}</h2>
    <span class="dim">{{ use.filtered().length === use.rows().length ? use.rows().length : use.filtered().length + ' / ' + use.rows().length }}</span>
    @if (use.agent(); as a) {
      <button class="fchip on" (click)="use.agent.set(null)" [attr.aria-label]="t('usage.clearAgent', { agent: use.meta[a].name })"><tg-agent-avatar [agent]="a" [size]="14" />{{ use.meta[a].name }} <svg class="ic xs x" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
    }
    @if (use.day() !== null) {
      <button class="fchip on" (click)="use.day.set(null)" [attr.aria-label]="t('usage.clearDay')">{{ use.dayText(use.day()!) }} <svg class="ic xs x" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
    }
    <span class="spacer"></span>
    <input class="cost-search" type="search" [placeholder]="t('usage.search')" [attr.aria-label]="t('usage.searchAria')" [value]="use.query()" (input)="use.query.set($any($event.target).value)" />
  </div>
  <div class="table-wrap">
    <table class="runs-table cost-table">
      <thead><tr>
        <th><button class="cost-sort" [class.on]="use.sort() === 'time'" (click)="use.sort.set('time')">{{ t('usage.time') }}{{ use.sort() === 'time' ? ' ↓' : '' }}</button></th>
        <th>Agent</th><th>{{ t('usage.request') }}</th>
        <th class="num"><button class="cost-sort" [class.on]="use.sort() === 'tokens'" (click)="use.sort.set('tokens')">{{ t('usage.tokens') }}{{ use.sort() === 'tokens' ? ' ↓' : '' }}</button></th>
        <th class="num">Input</th><th class="num">Cache</th><th class="num">Output</th>
        <th class="num"><button class="cost-sort" [class.on]="use.sort() === 'cost'" (click)="use.sort.set('cost')">{{ t('usage.cost') }}{{ use.sort() === 'cost' ? ' ↓' : '' }}</button></th>
      </tr></thead>
      <tbody>
        @for (r of use.tableRows(); track r.id) {
          <tr [class.cost-open]="use.openable().has(r.id)" [attr.tabindex]="use.openable().has(r.id) ? 0 : null"
              [attr.title]="use.openable().has(r.id) ? t('usage.openConversation') : null"
              (click)="use.open(r)" (keydown.enter)="use.open(r)">
            <td class="mono dim">{{ use.when(r.startedAt) }}</td>
            <td><span class="cell-agent" [title]="use.meta[r.agent].name"><tg-agent-avatar [agent]="r.agent" [size]="16" /></span></td>
            <td class="ellipsis prompt-cell" [title]="r.prompt">{{ r.prompt }}</td>
            <td class="num mono">{{ use.tok(use.tokens(r)) }}</td>
            <td class="num mono dim">{{ use.tok(r.usage?.inputTokens ?? 0) }}</td>
            <td class="num mono dim">{{ use.tok(r.usage?.cachedInputTokens ?? 0) }}</td>
            <td class="num mono dim">{{ use.tok(r.usage?.outputTokens ?? 0) }}</td>
            <td class="num mono" [class.cost-hi]="use.isTop(r)">{{ use.usd(use.costRow(r).usd) }}<span class="cost-src" [attr.data-src]="use.costRow(r).source" [title]="use.sourceLabel[use.costRow(r).source]"></span></td>
          </tr>
        } @empty {
          <tr><td colspan="8" class="dim">{{ use.rows().length ? t('usage.noMatch') : t('usage.noRuns') }}</td></tr>
        }
      </tbody>
    </table>
    @if (use.filtered().length > use.shown()) {
      <div class="cost-more"><button class="btn sm" (click)="use.shown.set(use.shown() + 50)">{{ t('usage.showMore', { n: use.min(50, use.filtered().length - use.shown()) }) }}</button><span class="dim">{{ t('usage.remaining', { n: use.filtered().length - use.shown() }) }}</span></div>
    }
  </div>
  <div class="cost-legend">
    <span><span class="cost-src" data-src="reported"></span>{{ t('usage.srcReported') }}</span>
    <span><span class="cost-src" data-src="estimated"></span>{{ t('usage.srcEstimated') }}</span>
    <span><span class="cost-src" data-src="unpriced"></span>{{ t('usage.unpriced') }}</span>
    <span class="spacer"></span>
    <span>{{ t('usage.clickRow') }}</span>
  </div>
</section>
  `,
})
export class UsageRuns {
  protected readonly t = t;
  protected readonly use = inject(UsageState);
}
