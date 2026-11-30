import { Component, inject } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { Markdown } from '../../../shared/ui/markdown';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** A plan the agent wrote in Chỉ hỏi, offered to carry out in Hỏi trước. */
@Component({
  selector: 'tg-proposal-card',
  imports: [AgentAvatar, Markdown],
  template: `
@if (chat.run(); as r) {
  @if (r.proposal && r.perm === 'read' && r.status !== 'running') {
    <section class="proposal-card" [attr.aria-label]="t('chat.proposal.label')">
      <div class="proposal-head">
        <tg-agent-avatar [agent]="r.agent" [size]="18" />
        <strong>{{ t('chat.proposal.title', { agent: meta[r.agent].name }) }}</strong>
        <span class="dim">{{ t('chat.proposal.readOnly') }}</span>
      </div>
      <details><summary>{{ t('chat.proposal.show') }}</summary><tg-markdown class="proposal-plan" [text]="r.proposal" /></details>
      <div class="permission-actions">
        <button class="btn ghost sm" (click)="chat.runs.dismissProposal(r.id)">{{ t('chat.proposal.no') }}</button>
        <button class="btn primary sm" [disabled]="chat.sending() || !!chat.blockedForEdit()" [title]="chat.blockedForEdit() ?? t('chat.proposal.goTip')" (click)="chat.actOnProposal(r)">{{ t('chat.proposal.go') }}</button>
      </div>
    </section>
  }
}
  `,
})
export class ProposalCard {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected readonly meta = AGENT_META;
}
