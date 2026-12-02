import { Component, computed, OnInit, inject } from '@angular/core';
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
    <section class="st-group">
      <h3>{{ t('settings.agentsInstalled') }}<span class="spacer"></span>
        <button class="btn ghost sm" (click)="agents.refresh()" [disabled]="agents.checking()">{{ agents.checking() ? t('settings.agentsDetecting') : t('settings.agentsRedetect') }}</button>
      </h3>
      <div class="st-box">
        @for (a of installed(); track a.id) {
          <div class="st-row lead">
            <tg-agent-avatar class="st-logo" [agent]="a.id" [size]="24" />
            <div class="st-row-text">
              <h4>{{ a.name }} <span class="mono dim">{{ a.version ?? t('settings.agentUnknownVersion') }}</span></h4>
              <span class="st-where" [title]="a.path ?? ''">{{ a.path }}</span>
            </div>
            <div class="st-ctl">
              @if (a.auth === 'ok') { <span class="st-status ok">{{ t('settings.agentSignedIn') }}</span> }
              @else if (a.auth === 'none') {
                <span class="st-status wait">{{ t('settings.agentNeedsLogin') }}</span>
                <button class="btn sm" [title]="meta[a.id].login" (click)="copy(meta[a.id].login)">{{ t('settings.agentCopyLogin') }}</button>
              }
              @else if (a.headless) { <span class="st-status">{{ t('settings.agentAuthUnknown') }}</span> }
              @else { <span class="st-status" [title]="t('settings.agentEditOnlyTitle')">{{ t('settings.agentEditOnly') }}</span> }
            </div>
          </div>
        } @empty {
          <div class="st-empty"><p>{{ agents.checking() ? t('settings.agentsDetectingList') : t('settings.agentsNotDetected') }}</p></div>
        }
      </div>
    </section>
    @if (missing().length) {
      <section class="st-group">
        <h3>{{ t('settings.agentsMissing') }}</h3>
        <div class="st-box">
          @for (a of missing(); track a.id) {
            <div class="st-row lead">
              <tg-agent-avatar class="st-logo" [agent]="a.id" [size]="24" />
              <div class="st-row-text"><h4>{{ a.name }}</h4><span class="st-where">{{ meta[a.id].install }}</span></div>
              <button class="btn sm" (click)="copy(meta[a.id].install)">{{ t('settings.agentCopyInstall') }}</button>
            </div>
          }
        </div>
      </section>
    }
  `,
})
export class AgentsPanel implements OnInit {
  protected readonly t = t;
  protected readonly agents = inject(AgentsService);
  protected readonly meta = AGENT_META;
  protected readonly installed = computed(() => this.agents.agents().filter((a) => a.path));
  protected readonly missing = computed(() => this.agents.agents().filter((a) => !a.path));
  ngOnInit() {
    if (!this.agents.agents().length && !this.agents.loading()) void this.agents.refresh();
  }

  protected async copy(text: string): Promise<void> {
    await copyText(text); // if it fails, the command is on screen
  }
}
