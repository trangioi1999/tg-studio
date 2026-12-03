import { Component, inject } from '@angular/core';
import { Markdown } from '../../../shared/ui/markdown';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** A plan the agent wrote in Chỉ hỏi, offered to carry out in Hỏi trước. */
@Component({
  selector: 'tg-proposal-card',
  imports: [Markdown],
  template: `
@if (chat.run(); as r) {
  @if (chat.proposalShown() && r.proposal) {
    <section class="proposal-card" [attr.aria-label]="t('chat.proposal.label')">
      <div class="proposal-head">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>
        <b>{{ t('chat.proposal.title') }}</b>
        <span class="proposal-sub mono ellipsis">{{ t('chat.proposal.readOnly') }}</span>
        <button class="proposal-x" [attr.aria-label]="t('chat.proposal.dismiss')" [title]="t('chat.proposal.dismiss')" (click)="chat.runs.dismissProposal(r.id)"><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
      </div>
      <tg-markdown class="proposal-plan" [text]="r.proposal" />
      <div class="proposal-foot">
        <span class="proposal-note">{{ t('chat.proposal.switches') }} <b>{{ t('chat.perm.ask') }}</b> {{ t('chat.proposal.sameSession') }}</span>
        <button class="btn proposal-go" [disabled]="chat.sending() || !!chat.blockedForEdit()" [title]="chat.blockedForEdit() ?? t('chat.proposal.goTip')" (click)="chat.actOnProposal(r)">{{ t('chat.proposal.go') }}</button>
        <button class="btn" [disabled]="chat.sending()" (click)="chat.editProposal(r)">{{ t('chat.proposal.edit') }}</button>
        @if (r.task) {
          <button class="btn" [disabled]="chat.sending() || !!chat.blockedForEdit()" (click)="chat.actOnProposal(r, 'draft')">{{ t('chat.proposal.draft') }}</button>
        }
      </div>
    </section>
  }
}
  `,
})
export class ProposalCard {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
}
