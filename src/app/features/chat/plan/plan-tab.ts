import { Component, inject } from '@angular/core';
import { effect, signal, untracked } from '@angular/core';
import { BridgeNote } from '../../../core/protocol';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { ChatState } from '../chat.state';
import { fmtDate } from '../../../shared/utils/format';
import { t, tryT } from '../../../i18n/translate';

/** The agent's plan and the notes agents share through tg-bridge. */
@Component({
  selector: 'tg-plan-tab',
  imports: [AgentAvatar],
  template: `
@if (chat.run()?.plan?.length) {
  <ul class="ap-plan">
    @for (p of chat.run()!.plan; track $index) {
      <li [attr.data-status]="p.status">
        <span class="plan-mark" aria-hidden="true"></span>
        <span>{{ p.content }}</span>
        <span class="sr-only">{{ planLabel(p.status) }}</span>
      </li>
    }
  </ul>
} @else {
  <p class="dim">{{ t('chat.plan.none') }}</p>
}
<div class="ap-notes" [attr.aria-label]="t('chat.plan.notes')">
  <div class="label">{{ t('chat.plan.notesTitle') }}</div>
  @for (n of notes(); track $index) {
    <article class="ap-note">
      <div class="ap-note-head"><tg-agent-avatar [agent]="n.agent" [size]="16" /><strong>{{ n.topic }}</strong><span class="spacer"></span><span class="dim">{{ time(n.at) }}</span></div>
      <p>{{ n.text }}</p>
    </article>
  } @empty {
    <p class="dim">{{ t('chat.plan.noNotesBefore') }} <code>write_note</code>{{ t('chat.plan.noNotesAfter') }}</p>
  }
</div>
  `,
})
export class PlanTab {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected planLabel(status: string): string {
    return tryT(`chat.plan.${status}`) ?? status;
  }
  protected readonly notes = signal<BridgeNote[]>([]);
  private noteLoads = 0;
  /** Notes reload when the tab opens and whenever the run says more. */
  private readonly loadNotes = effect(() => {
    const id = this.chat.run()?.id;
    if (!id) return;
    this.chat.run()?.lines.length;
    const ticket = ++this.noteLoads;
    // Only the latest load counts: switching conversations quickly must not show old notes.
    untracked(() => void this.chat.runs.bridgeNotes(id).then((n) => ticket === this.noteLoads && this.notes.set(n), () => ticket === this.noteLoads && this.notes.set([])));
  });

  protected time(ms: number): string {
    return fmtDate(ms, { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
  }
}
