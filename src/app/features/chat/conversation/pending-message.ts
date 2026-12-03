import { Component, inject } from '@angular/core';
import { t } from '../../../i18n/translate';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { ChatState } from '../chat.state';
import { UserMessage } from './user-message';

/** The message just sent, shown while the agent starts (that takes seconds). */
@Component({
  selector: 'tg-pending-message',
  imports: [AgentAvatar, UserMessage],
  template: `
@if (chat.pending(); as p) {
  <tg-user-message [text]="p.text" />
  <div class="boot-status" role="status">
    @if (p.agent) { <tg-agent-avatar [agent]="p.agent" [size]="20" /> }
    <span>{{ p.agent ? t('conversation.startingAgent', { name: meta[p.agent].name }) : t('conversation.startingAgents') }}</span>
    <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
  </div>
  <span class="mo-indet" aria-hidden="true"></span>
}
  `,
})
export class PendingMessage {
  protected readonly chat = inject(ChatState);
  protected readonly meta = AGENT_META;
  protected readonly t = t;
}
