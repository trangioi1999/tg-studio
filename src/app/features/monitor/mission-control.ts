import { Component, computed, inject } from '@angular/core';
import { fmtTokens, fmtUsd } from '../../shared/utils/format';
import { RunsService } from '../../services/runs/runs.service';
import { Run } from '../../services/runs/run';
import { UiService } from '../../services/app/ui.service';
import { AGENT_META } from '../../services/agents/agent-meta';
import { Mascot } from '../../shared/ui/mascot';
import { boardKpis } from './board';
import { t } from '../../i18n/translate';

/** Board `Agents`: today's numbers in one strip, ending with Tegi when an agent waits for you. */
@Component({
  selector: 'tg-mission-control',
  imports: [Mascot],
  template: `
    <div class="ab-kpis">
      <dl class="ab-stats" [attr.aria-label]="t('board.sessionAria')">
        @for (s of stats(); track s.label) {
          <div [class.ab-attention]="s.attention"><dd class="mono">{{ s.value }}</dd><dt>{{ s.label }}</dt></div>
        }
      </dl>
      @if (needs(); as r) {
        <button class="ab-tegi" type="button" (click)="ui.openRun(r.id)">
          <tg-mascot pose="waiting" [size]="40" />
          <span><b>{{ t('board.needsYouAgent', { agent: short(r) }) }}</b><span>{{ t('board.allowFromCard') }}</span></span>
        </button>
      }
    </div>
  `,
})
export class MissionControl {
  protected readonly t = t;
  protected readonly runs = inject(RunsService);
  protected readonly ui = inject(UiService);
  protected readonly needs = computed(() => this.runs.runs().find((r) => r.permissions.length) ?? null);
  protected short(r: Run): string {
    return AGENT_META[r.agent].name.replace(/ (Code|CLI)$/, '');
  }
  protected readonly stats = computed(() => {
    const k = boardKpis(this.runs.runs(), this.runs.now());
    return [
      { label: t('board.kRunning'), value: String(k.running), attention: false },
      { label: t('board.kNeeds'), value: String(k.needs), attention: k.needs > 0 },
      { label: t('board.kDone'), value: String(k.doneToday), attention: false },
      { label: t('board.kSpent'), value: fmtUsd(k.spentToday ?? 0), attention: false },
      { label: t('board.kTokens'), value: fmtTokens(k.tokensToday), attention: false },
    ];
  });
}
