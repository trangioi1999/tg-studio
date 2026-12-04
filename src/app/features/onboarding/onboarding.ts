import { Component, computed, inject } from '@angular/core';
import { DetectedAgent } from '../../core/protocol';
import { AgentsService } from '../../services/agents/agents.service';
import { UiService } from '../../services/app/ui.service';
import { WorkspaceService } from '../../services/workspace.service';
import { Mascot } from '../../shared/ui/mascot';
import { I18nKey, t } from '../../i18n/translate';

/** Set once the welcome was skipped or finished. */
export const ONBOARDED_KEY = 'tg.onboarded';
/** Folders opened before; someone who has one is not new. */
const RECENT_KEY = 'tg.recent';

/** First launch only: never onboarded and never opened a folder. */
export function needsOnboarding(): boolean {
  try {
    return !localStorage.getItem(ONBOARDED_KEY) && !localStorage.getItem(RECENT_KEY);
  } catch {
    return false;
  }
}

interface AgentRow {
  agent: DetectedAgent;
  where: string;
  state: 'ok' | 'signin' | 'ready' | 'missing';
  status: string;
  cta: string;
  primary: boolean;
}

const STEPS: I18nKey[] = ['onboard.stepAgents', 'onboard.stepFolder', 'onboard.stepTask'];

/** The first-launch welcome (board `Onboarding`): the agents found on PATH, then open a folder. */
@Component({
  selector: 'tg-onboarding',
  imports: [Mascot],
  template: `
    <div class="ob">
      <div class="ob-col">
        <ol class="ob-steps" [attr.aria-label]="t('onboard.steps')">
          @for (s of steps; track s; let i = $index; let last = $last) {
            <li [class.on]="i === 0" [attr.aria-current]="i === 0 ? 'step' : null"><span class="ob-n">{{ i + 1 }}</span>{{ t(s) }}@if (!last) { <span class="ob-line" aria-hidden="true"></span> }</li>
          }
        </ol>
        <div class="ob-hero">
          <div class="ob-copy">
            <h1>{{ t('onboard.title') }}</h1>
            <p>{{ t('onboard.lead') }}</p>
          </div>
          <div class="ob-tegi">
            <span class="ob-bubble">{{ t('onboard.helloBefore') }}<b>Tegi</b>{{ t('onboard.helloAfter') }}</span>
            <tg-mascot pose="success" [size]="140" [lead]="true" />
          </div>
        </div>
        <div class="ob-agents">
          @for (r of rows(); track r.agent.id) {
            <div class="ob-agent" [attr.data-state]="r.state">
              <img [src]="'agents/' + r.agent.id + '.svg'" alt="" width="40" height="40" />
              <span class="ob-who"><b>{{ r.agent.name }}</b><span class="mono ellipsis" [title]="r.where">{{ r.where }}</span><span class="ob-status">{{ r.status }}</span></span>
              <button class="btn" [class.primary]="r.primary" (click)="act(r)">{{ r.cta }}</button>
            </div>
          }
        </div>
        <div class="ob-path">
          <span>{{ t('onboard.pathNote') }} <button class="link" (click)="ui.openSettings('diagnostics')">{{ t('onboard.pathLink') }}</button>.</span>
          <button class="btn" [disabled]="agents.loading()" (click)="agents.refresh()">{{ t('onboard.scan') }}</button>
        </div>
        <div class="ob-foot">
          <button class="btn ghost" (click)="finish()">{{ t('onboard.skip') }}</button>
          <button class="btn primary" (click)="finish(true)">{{ t('onboard.continue') }}</button>
        </div>
      </div>
    </div>
  `,
})
export class Onboarding {
  protected readonly agents = inject(AgentsService);
  protected readonly ui = inject(UiService);
  private readonly workspace = inject(WorkspaceService);
  protected readonly t = t;
  protected readonly steps = STEPS;

  protected readonly rows = computed<AgentRow[]>(() => this.agents.agents().map((agent) => {
    if (!agent.path) return { agent, where: t('onboard.notFound', { binary: agent.binary }), state: 'missing', status: t('onboard.notInstalled'), cta: t('onboard.howToInstall'), primary: false };
    const where = agent.version ? `${agent.path} · ${agent.version}` : agent.path;
    if (agent.auth === 'none') return { agent, where, state: 'signin', status: t('onboard.notSignedIn'), cta: t('onboard.signIn'), primary: true };
    return { agent, where, state: agent.auth === 'ok' ? 'ok' : 'ready', status: t(agent.auth === 'ok' ? 'onboard.signedIn' : 'onboard.ready'), cta: t('onboard.settings'), primary: false };
  }));

  protected act(r: AgentRow): void {
    this.ui.openSettings(r.state === 'signin' ? 'accounts' : 'agents');
    this.remember();
  }

  protected finish(open = false): void {
    this.remember();
    this.ui.screen.set('chat');
    if (open) void this.workspace.pickFolder();
  }

  private remember(): void {
    try { localStorage.setItem(ONBOARDED_KEY, '1'); } catch { /* shows again next launch */ }
  }
}
