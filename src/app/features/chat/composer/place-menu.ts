import { Component, computed, inject } from '@angular/core';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** Where a new code task works: the user's folder, or a draft from a branch. */
@Component({
  selector: 'tg-place-menu',
  imports: [],
  host: { class: 'pop-anchor' },
  template: `
      <button class="cx-chip" [class.open]="chat.menu() === 'place'" aria-haspopup="true" [attr.aria-expanded]="chat.menu() === 'place'" [disabled]="chat.team() === 'parallel'" [attr.aria-label]="tip()" [attr.data-tip]="chat.team() === 'parallel' ? tip() : null" (click)="chat.toggleMenu('place')">
        @if (chat.effectivePlace() === 'direct') { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg> }
        @else { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9"/></svg> }
        <span class="ellipsis">{{ label() }}</span>
      </button>
      @if (chat.menu() === 'place') {
        <div class="pop place-pop" role="listbox" [attr.aria-label]="t('chat.place.menu')" (keydown.escape)="chat.menu.set(null)">
          <button role="option" class="opt tall" [class.on]="chat.place() === 'direct'" [attr.aria-selected]="chat.place() === 'direct'" (click)="chat.setPlace('direct')">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
            <span class="grow"><strong>{{ t('chat.place.direct') }}</strong><span class="opt-desc">{{ t('chat.place.directDesc') }}</span></span>
            @if (chat.place() === 'direct') { <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> }
          </button>
          <div class="pop-title">{{ t('chat.place.draftFrom') }}</div>
          @for (b of chat.branches(); track b) {
            <button role="option" class="opt" [class.on]="chat.place() === 'draft' && (chat.base() ?? chat.workspace.repo()?.branch) === b" (click)="chat.setPlace('draft', b)">
              <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9"/></svg><span class="grow mono ellipsis">{{ b }}</span>
              @if (b === chat.workspace.repo()?.branch) { <span class="dim">{{ t('chat.place.current') }}</span> }
            </button>
          } @empty {
            <button role="option" class="opt" [class.on]="chat.place() === 'draft'" (click)="chat.setPlace('draft')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9"/></svg><span class="grow">{{ t('chat.place.head') }}</span></button>
          }
          <p class="pop-note">{{ t('chat.place.draftNote') }}</p>
        </div>
      }
  `,
})
export class PlaceMenu {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected readonly tip = computed(() => {
    const chat = this.chat;
    if (chat.team() === 'parallel') return t('chat.place.tipParallel');
    if (chat.effectivePlace() === 'direct') return t('chat.place.direct');
    return t('chat.place.tipDraft', { branch: chat.base() ?? chat.workspace.repo()?.branch ?? 'HEAD' });
  });

  /** The chip's text (board `Chat`): "In place", or "Draft · main". */
  protected readonly label = computed(() => {
    const chat = this.chat;
    if (chat.team() === 'parallel') return t('chat.place.chipDrafts');
    if (chat.effectivePlace() === 'direct') return t('chat.place.chipDirect');
    return t('chat.place.chipDraft', { branch: chat.base() ?? chat.workspace.repo()?.branch ?? 'HEAD' });
  });
}
