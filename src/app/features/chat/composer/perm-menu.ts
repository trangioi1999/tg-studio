import { Component, computed, inject } from '@angular/core';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** What the agent may do: answer only, edit asking first, or edit on its own. */
@Component({
  selector: 'tg-perm-menu',
  imports: [],
  host: { class: 'pop-anchor' },
  template: `
      <button class="cx-ib" [class.open]="chat.menu() === 'perm'" [attr.data-perm]="chat.perm()" aria-haspopup="true" [attr.aria-expanded]="chat.menu() === 'perm'" [attr.aria-label]="tip()" [attr.data-tip]="tip()" (click)="chat.toggleMenu('perm')">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 6v6c0 4.4 3.4 8.2 8 9 4.6-.8 8-4.6 8-9V6Z"/>
          @switch (chat.perm()) {
            @case ('read') { <path d="M8.5 12s1.3-2.5 3.5-2.5 3.5 2.5 3.5 2.5-1.3 2.5-3.5 2.5-3.5-2.5-3.5-2.5z"/> }
            @case ('auto') { <path d="m13 8-3 4.5h4l-3 4.5"/> }
            @default { <path d="M12 8v4M12 15.5v.5"/> }
          }
        </svg>
      </button>
      @if (chat.menu() === 'perm') {
        <div class="pop perm-pop" role="listbox" [attr.aria-label]="t('chat.perm.menu')" (keydown.escape)="chat.menu.set(null)">
          <button role="option" class="opt tall" [class.on]="chat.perm() === 'read'" [attr.aria-selected]="chat.perm() === 'read'" [disabled]="chat.team() !== 'single'" (click)="chat.setPerm('read')">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>
            <span class="grow"><strong>{{ t('chat.perm.read') }}</strong><span class="opt-desc">{{ t('chat.perm.readDesc') }}@if (chat.team() !== 'single') { {{ t('chat.perm.readTeam') }} }</span></span>
            @if (chat.perm() === 'read') { <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> }
          </button>
          <button role="option" class="opt tall" [class.on]="chat.perm() === 'ask'" [attr.aria-selected]="chat.perm() === 'ask'" (click)="chat.setPerm('ask')">
            <svg class="ic perm-edit" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
            <span class="grow"><strong>{{ t('chat.perm.askTitle') }} <span class="dim">{{ t('chat.perm.needsRepo') }}</span></strong><span class="opt-desc">{{ t('chat.perm.askDesc') }}</span></span>
            @if (chat.perm() === 'ask') { <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> }
          </button>
          <button role="option" class="opt tall" [class.on]="chat.perm() === 'auto'" [attr.aria-selected]="chat.perm() === 'auto'" (click)="chat.setPerm('auto')">
            <svg class="ic perm-auto" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>
            <span class="grow"><strong>{{ t('chat.perm.auto') }} <span class="dim">{{ t('chat.perm.needsRepo') }}</span></strong><span class="opt-desc">{{ t('chat.perm.autoDesc') }}</span></span>
            @if (chat.perm() === 'auto') { <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> }
          </button>
        </div>
      }
  `,
})
export class PermMenu {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected readonly tip = computed(() => t(({ read: 'chat.perm.read', ask: 'chat.perm.ask', auto: 'chat.perm.auto' } as const)[this.chat.perm()]));
}
