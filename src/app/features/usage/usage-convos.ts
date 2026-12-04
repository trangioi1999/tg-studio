import { Component, inject } from '@angular/core';
import { UsageState } from './usage.state';
import { t } from '../../i18n/translate';

/** Board `Usage`, "Most expensive conversations": the five that cost most in the range. */
@Component({
  selector: 'tg-usage-convos',
  template: `
<section class="pg-card uc" [attr.aria-label]="t('usage.convosTitle')">
  <div class="uc-head">
    <h2>{{ t('usage.convosTitle') }}</h2>
    <span class="spacer"></span>
    @if (use.rows().length) { <button class="uc-link" (click)="seeAll()">{{ t('usage.seeAllRuns', { n: use.rows().length }) }}</button> }
  </div>
  <div class="table-wrap">
    <table class="uc-table">
      <thead><tr>
        <th>{{ t('usage.convo') }}</th><th>{{ t('usage.convoAgents') }}</th>
        <th class="num">In</th><th class="num">Out</th><th class="num">Cache</th><th class="num uc-cost-h">{{ t('usage.cost') }}</th>
      </tr></thead>
      <tbody>
        @for (c of use.conversations(); track c.key) {
          <tr [class.uc-open]="c.open" [attr.tabindex]="c.open ? 0 : null" [attr.title]="c.open ? t('usage.openConversation') : null"
              (click)="use.openConversation(c)" (keydown.enter)="use.openConversation(c)">
            <td class="uc-convo"><b class="ellipsis">{{ c.title || t('usage.untitled') }}</b><span class="ellipsis">{{ use.convoMeta(c) }}</span></td>
            <td><span class="uc-agents">
              @for (a of c.agents; track a) { <img [src]="'agents/' + a + '.svg'" [alt]="use.meta[a].name" width="18" height="18" /> }
              @if (c.subs) { <span class="uc-subs">{{ t('usage.subAgents', { n: c.subs }) }}</span> }
            </span></td>
            <td class="num mono">{{ c.hasTokens ? use.tok(c.input) : '—' }}</td>
            <td class="num mono">{{ c.hasTokens ? use.tok(c.output) : '—' }}</td>
            <td class="num mono">{{ use.convoCache(c) }}</td>
            <td class="num"><span class="uc-cost"><span class="uc-bar" aria-hidden="true"><i [style.width.%]="c.width"></i></span><b class="mono">{{ use.usd(c.cost) }}</b></span></td>
          </tr>
        } @empty {
          <tr><td colspan="6" class="dim">{{ t('usage.noRuns') }}</td></tr>
        }
      </tbody>
    </table>
  </div>
</section>
  `,
})
export class UsageConvos {
  protected readonly t = t;
  protected readonly use = inject(UsageState);

  protected seeAll(): void {
    document.getElementById('usage-runs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
