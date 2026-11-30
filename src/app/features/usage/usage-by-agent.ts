import { Component, inject } from '@angular/core';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { UsageState } from './usage.state';
import { t } from '../../i18n/translate';

/** Each agent's share of the range; picking one filters the runs. */
@Component({
  selector: 'tg-usage-by-agent',
  imports: [AgentAvatar],
  template: `
<section class="pg-card" [attr.aria-label]="t('usage.byAgent')">
  <div class="pg-card-head"><h2>{{ t('usage.byAgent') }}</h2><span class="spacer"></span><span class="dim">{{ t('usage.clickToFilter') }}</span></div>
  <div class="cost-split">
    @for (a of use.shares(); track a.agent) {
      <button class="cost-split-row" [class.on]="use.agent() === a.agent" [attr.aria-pressed]="use.agent() === a.agent" (click)="use.toggleAgent(a.agent)">
        <tg-agent-avatar [agent]="a.agent" [size]="22" />
        <span class="cost-split-main">
          <span class="cost-split-name"><span class="ellipsis">{{ use.meta[a.agent].name }}</span><span class="dim">{{ use.round(a.share) }}%</span></span>
          @if (a.share > 0) { <span class="cost-track"><i [style.width.%]="a.share" [style.background]="use.meta[a.agent].chart"></i></span> }
        </span>
        <span class="cost-split-amt mono">{{ use.usd(a.cost) }}<small>{{ use.tok(a.tokens) }} tok · {{ t('usage.nRuns', { n: a.runs }) }}</small></span>
      </button>
    } @empty {
      <p class="dim">{{ t('usage.noRuns') }}</p>
    }
  </div>
</section>
  `,
})
export class UsageByAgent {
  protected readonly t = t;
  protected readonly use = inject(UsageState);
}
