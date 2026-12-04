import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AgentId } from '../../core/protocol';
import { AGENT_META } from '../../services/agents/agent-meta';
import { ACCOUNT_AGENTS } from '../../services/agents/accounts.service';
import { NoticesService } from '../../services/app/notices.service';
import { UiService } from '../../services/app/ui.service';
import { VersionService } from '../../services/app/version.service';
import { RunsService } from '../../services/runs/runs.service';
import { BudgetService } from '../../services/usage/budget.service';
import { limitView } from '../../services/usage/limits';
import { fmtTime, fmtUsd } from '../../shared/utils/format';
import { t } from '../../i18n/translate';

const REPO = 'https://github.com/trangioi1999/tg-studio';

export interface Banner {
  /** Dismissing hides this exact banner for the session; a new value shows again. */
  key: string;
  tone: 'accent' | 'wait' | 'fail';
  lead: string;
  rest: string;
  action: { label: string; primary: boolean; run: () => void } | null;
}

const short = (agent: AgentId) => AGENT_META[agent].name.replace(/ (Code|CLI)$/, '');

/** Banners at the top of the chat (board `Notices`): a new release, the budget, a plan limit hit. */
@Component({
  selector: 'tg-chat-banners',
  template: `
    @if (shown().length) {
      <div class="bn-stack">
        @for (b of shown(); track b.key) {
          <div class="bn" [attr.data-tone]="b.tone" role="status">
            <span class="bn-dot" aria-hidden="true"></span>
            <span class="bn-text"><b>{{ b.lead }}</b> {{ b.rest }}</span>
            @if (b.action; as a) {
              @if (a.primary) { <button class="btn primary sm" (click)="a.run()">{{ a.label }}</button> }
              @else { <button class="bn-link" (click)="a.run()">{{ a.label }}</button> }
            }
            <button class="bn-x" (click)="notices.hideBanner(b.key)" [attr.aria-label]="t('shell.dismissNotice')"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
          </div>
        }
      </div>
    }
  `,
})
export class ChatBanners {
  private readonly backend = inject(AgentBackend);
  private readonly version = inject(VersionService);
  private readonly budget = inject(BudgetService);
  private readonly runs = inject(RunsService);
  private readonly ui = inject(UiService);
  protected readonly notices = inject(NoticesService);
  protected readonly t = t;
  /** A limit banner leaves on its own once the window resets. */
  private readonly now = signal(Date.now());

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  readonly banners = computed<Banner[]>(() => {
    const out: Banner[] = [];
    const latest = this.version.latest();
    if (latest?.newer) {
      out.push({
        key: `update:${latest.latest}`, tone: 'accent',
        lead: t('notice.updateLead', { version: latest.latest }), rest: t('notice.updateRest'),
        action: { label: t('notice.updateAction'), primary: true, run: () => void this.backend.openUrl(`${REPO}/releases/tag/v${latest.latest}`).catch(() => {}) },
      });
    }
    const { daily, monthly } = this.budget.budgets();
    const toBudget = { label: t('notice.budget'), primary: false, run: () => this.ui.openSettings('budget') };
    const day = this.budget.dailyLevel();
    const month = this.budget.monthlyLevel();
    if (daily !== null && (day === 'warn' || day === 'over')) {
      const pct = Math.floor((this.budget.todayCost() / daily) * 100);
      out.push(day === 'over'
        ? { key: `budget:day:over:${daily}`, tone: 'fail', lead: t('notice.dayOverLead'), rest: t('notice.overRest', { limit: fmtUsd(daily) }), action: toBudget }
        : { key: `budget:day:warn:${daily}`, tone: 'wait', lead: t('notice.dayWarnLead', { pct }), rest: t('notice.warnRest', { limit: fmtUsd(daily) }), action: toBudget });
    } else if (monthly !== null && (month === 'warn' || month === 'over')) {
      const pct = Math.floor((this.budget.monthCost() / monthly) * 100);
      out.push(month === 'over'
        ? { key: `budget:month:over:${monthly}`, tone: 'fail', lead: t('notice.monthOverLead'), rest: t('notice.overRest', { limit: fmtUsd(monthly) }), action: toBudget }
        : { key: `budget:month:warn:${monthly}`, tone: 'wait', lead: t('notice.monthWarnLead', { pct }), rest: t('notice.warnRest', { limit: fmtUsd(monthly) }), action: toBudget });
    }
    const now = this.now();
    for (const [agent, limits] of Object.entries(this.runs.limits()) as [AgentId, NonNullable<ReturnType<RunsService['limits']>[AgentId]>][]) {
      for (const w of limits.windows) {
        const v = limitView(w, now);
        if (v.reset || (v.level !== 'over' && w.status !== 'rejected')) continue;
        out.push({
          key: `limit:${agent}:${w.id}:${w.resetsAt ?? ''}`, tone: 'fail',
          lead: t('notice.limitLead', { agent: short(agent), name: v.name }),
          rest: w.resetsAt ? t('notice.limitResets', { time: fmtTime(w.resetsAt) }) : '',
          action: ACCOUNT_AGENTS.includes(agent) ? { label: t('notice.switchAccount'), primary: false, run: () => this.ui.openSettings('accounts') } : null,
        });
        break;
      }
    }
    return out;
  });

  protected readonly shown = computed(() => {
    const hidden = this.notices.hiddenBanners();
    return this.banners().filter((b) => !hidden.has(b.key));
  });
}
