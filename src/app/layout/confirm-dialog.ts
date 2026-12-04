import { Component, ElementRef, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ConfirmService } from '../services/app/confirm.service';
import { errorText } from '../shared/utils/errors';
import { t } from '../i18n/translate';

const ICON = {
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
};

/** The one confirmation dialog of the app (board `ConfirmDelete`): what goes, and a danger button. */
@Component({
  selector: 'tg-confirm-dialog',
  template: `
    @if (confirm.current(); as c) {
      <div class="cd-backdrop" (pointerdown)="cancel()"></div>
      <div #dialog class="cd" role="alertdialog" aria-modal="true" aria-labelledby="cd-title" aria-describedby="cd-desc" (keydown)="key($event)">
        <span class="cd-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path [attr.d]="icons[c.icon]"/></svg></span>
        <b id="cd-title" class="cd-title">{{ c.title }}</b>
        <span id="cd-desc" class="cd-desc">{{ c.desc }}</span>
        @if (c.items.length) {
          <div class="cd-items">
            @for (i of c.items; track $index) {
              <span class="cd-item"><span class="mono ellipsis">{{ i.name }}</span><span class="mono cd-val" [attr.data-tone]="i.tone ?? null">{{ i.value }}</span></span>
            }
          </div>
        }
        @if (c.note) { <span class="cd-note">{{ c.note }}</span> }
        @if (error(); as e) { <p class="error-text" role="alert">{{ e }}</p> }
        <div class="cd-actions">
          <button #cancelBtn class="btn" (click)="cancel()">{{ t('common.cancel') }}</button>
          <button class="btn danger" [disabled]="busy()" (click)="go(c.run)">{{ c.cta }}</button>
        </div>
      </div>
    }
  `,
})
export class ConfirmDialog {
  protected readonly confirm = inject(ConfirmService);
  protected readonly t = t;
  protected readonly icons = ICON;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly dialog = viewChild<ElementRef<HTMLElement>>('dialog');
  private readonly cancelBtn = viewChild<ElementRef<HTMLButtonElement>>('cancelBtn');

  constructor() {
    // A new question starts clean, with the focus on the safe choice.
    effect(() => {
      if (!this.confirm.current()) return;
      untracked(() => {
        this.error.set(null);
        this.busy.set(false);
        setTimeout(() => this.cancelBtn()?.nativeElement.focus());
      });
    });
  }

  protected cancel(): void {
    if (!this.busy()) this.confirm.close();
  }

  protected async go(run: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await run();
      this.busy.set(false);
      this.confirm.close();
    } catch (e) {
      this.error.set(errorText(e));
      this.busy.set(false);
    }
  }

  protected key(e: KeyboardEvent): void {
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      this.cancel();
    } else if (e.key === 'Tab') {
      // aria-modal: Tab goes round the two buttons.
      const buttons = [...(this.dialog()?.nativeElement.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])];
      if (!buttons.length) return;
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.shiftKey ? (at <= 0 ? buttons.length - 1 : at - 1) : (at + 1) % buttons.length;
      e.preventDefault();
      buttons[next].focus();
    }
  }
}
