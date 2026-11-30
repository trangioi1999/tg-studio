import { Component, OnInit, inject } from '@angular/core';
import { AgentsService } from '../../services/agents/agents.service';
import { AGENT_META } from '../../services/agents/agent-meta';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { copyText } from '../../shared/utils/clipboard';
import { t } from '../../i18n/translate';

/** Cài đặt > Agent: the CLIs found on this machine, with the command to install or log in. */
@Component({
  selector: 'tg-agents-panel',
  imports: [AgentAvatar],
  template: `
    <div class="set-section">
      <div class="set-bar">
        <p class="dim set-lead">{{ t('settings.agentsLead') }}</p>
        <button class="btn sm" (click)="agents.refresh()" [disabled]="agents.checking()">
          {{ agents.checking() ? t('settings.agentsDetecting') : t('settings.agentsRedetect') }}
        </button>
      </div>
      <ul class="agent-list pg-card">
        @for (a of agents.agents(); track a.id) {
          <li class="agent-row" [class.missing]="!a.path">
            <tg-agent-avatar [agent]="a.id" [size]="24" />
            <div class="agent-info grow">
              <div class="agent-name">
                {{ a.name }}
                @if (a.path && a.auth === 'ok') { <span class="tag ok">{{ t('settings.agentSignedIn') }}</span> }
                @else if (a.path && a.auth === 'none') { <span class="tag warn">{{ t('settings.agentNeedsLogin') }}</span> }
                @else if (a.path && a.headless) { <span class="tag">{{ t('settings.agentAuthUnknown') }}</span> }
                @else if (a.path) { <span class="tag" [title]="t('settings.agentEditOnlyTitle')">{{ t('settings.agentEditOnly') }}</span> }
                @else { <span class="tag warn">{{ t('settings.agentNotInstalled') }}</span> }
              </div>
              @if (a.path) {
                <div class="mono dim ellipsis" [title]="a.path">{{ a.version ?? t('settings.agentUnknownVersion') }}</div>
                @if (a.auth === 'none') { <code class="mono hint">{{ meta[a.id].login }}</code> }
              } @else {
                <code class="mono hint">{{ meta[a.id].install }}</code>
              }
            </div>
            @if (!a.path) {
              <button class="btn ghost sm" (click)="copy(meta[a.id].install)">{{ t('settings.agentCopyInstall') }}</button>
            } @else if (a.auth === 'none') {
              <button class="btn ghost sm" (click)="copy(meta[a.id].login)">{{ t('settings.agentCopyLogin') }}</button>
            }
          </li>
        } @empty {
          <li class="dim pad">{{ agents.checking() ? t('settings.agentsDetectingList') : t('settings.agentsNotDetected') }}</li>
        }
      </ul>
    </div>
  `,
})
export class AgentsPanel implements OnInit {
  protected readonly t = t;
  protected readonly agents = inject(AgentsService);
  protected readonly meta = AGENT_META;
  ngOnInit() {
    if (!this.agents.agents().length && !this.agents.loading()) void this.agents.refresh();
  }

  protected async copy(text: string): Promise<void> {
    await copyText(text); // if it fails, the command is on screen
  }
}
