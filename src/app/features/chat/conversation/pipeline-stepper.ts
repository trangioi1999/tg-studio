import { Component, inject } from '@angular/core';
import { I18nKey, t } from '../../../i18n/translate';
import { Run } from '../../../services/runs/run';
import { Pipeline } from '../../../services/runs/pipeline.service';
import { costOf } from '../../../services/usage/pricing';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { fmtDuration, fmtUsd } from '../../../shared/utils/format';
import { ChatState } from '../chat.state';

type StepState = 'done' | 'running' | 'failed' | 'pending';

const STATE_LABEL: Record<StepState, I18nKey> = {
  done: 'conversation.stepDone',
  running: 'conversation.stepRunning',
  failed: 'conversation.stepError',
  pending: 'conversation.stepWaiting',
};

/** What the built-in steps do (board `Pipeline`); a step the user named differently shows none. */
const STEP_DESC: Record<string, I18nKey> = {
  plan: 'conversation.stepDescPlan',
  build: 'conversation.stepDescBuild',
  review: 'conversation.stepDescReview',
};

/** Where a pipeline is (board `Pipeline`): one card per step, done, running or still to come. */
@Component({
  selector: 'tg-pipeline-stepper',
  imports: [AgentAvatar],
  template: `
@if (chat.pipelineOf(); as po) {
  <span class="st-lbl pl-kicker">{{ t('conversation.pipelineKicker') }}</span>
  <ol class="stepper" [attr.aria-label]="t('conversation.steps')">
    @for (s of po.pipeline.steps; track $index; let i = $index; let last = $last) {
      @let state = stepState(po.pipeline, i);
      <li [attr.data-state]="state" [class.current]="i === po.step">
        <button [disabled]="!po.pipeline.runIds[i]" (click)="chat.runs.selectedId.set(po.pipeline.runIds[i]!)">
          <span class="pl-top"><span class="mono pl-n">{{ t('conversation.stepN', { n: i + 1 }) }}</span><span class="pill" [attr.data-status]="pillStatus(state)">{{ t(stateLabel[state]) }}</span></span>
          <span class="pl-who"><tg-agent-avatar [agent]="s.agent" [size]="24" /><b class="ellipsis">{{ s.name }}</b></span>
          @if (desc(s.name); as d) { <span class="pl-desc">{{ t(d) }}</span> }
          <span class="mono pl-meta">{{ meta(po.pipeline, i, state) }}</span>
        </button>
        @if (!last) { <span class="pl-arrow" aria-hidden="true">→</span> }
      </li>
    }
  </ol>
  @if (po.pipeline.error) { <p class="error-text">{{ po.pipeline.error }}</p> }
}
  `,
})
export class PipelineStepper {
  protected readonly chat = inject(ChatState);
  protected readonly t = t;
  protected readonly stateLabel = STATE_LABEL;

  protected stepState(p: Pipeline, i: number): StepState {
    const run = this.runOf(p, i);
    if (!run) return i < p.current ? 'done' : 'pending';
    return run.status === 'running' ? 'running' : run.status === 'done' ? 'done' : 'failed';
  }

  /** The shared pill colours: a step still to come is neutral. */
  protected pillStatus(state: StepState): string {
    return state === 'pending' ? 'stopped' : state;
  }

  protected desc(name: string): I18nKey | null {
    return STEP_DESC[name.trim().toLowerCase()] ?? null;
  }

  /** "2:10 · $0.12", "3:48 · running", or "starts after step 2". */
  protected meta(p: Pipeline, i: number, state: StepState): string {
    const run = this.runOf(p, i);
    if (!run) return i === 0 ? '' : t('conversation.stepAfter', { n: i });
    const time = fmtDuration(Math.max(0, (run.endedAt ?? this.chat.runs.now()) - run.startedAt));
    if (state === 'running') return `${time} · ${t('conversation.stepRunning').toLocaleLowerCase()}`;
    const usd = costOf(run.agent, run.usage, run.startedAt, run.model).usd;
    return usd !== null ? `${time} · ${fmtUsd(usd)}` : time;
  }

  private runOf(p: Pipeline, i: number): Run | null {
    const id = p.runIds[i];
    return id ? this.chat.runs.runs().find((r) => r.id === id) ?? null : null;
  }
}
