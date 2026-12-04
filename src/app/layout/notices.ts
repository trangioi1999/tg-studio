import { Component, inject } from '@angular/core';
import { BudgetService } from '../services/usage/budget.service';
import { NoticesService, Toast } from '../services/app/notices.service';
import { UiService } from '../services/app/ui.service';
import { t } from '../i18n/translate';

/**
 * Toasts (board `Notices`), bottom right over every screen. Budget stops stay until dismissed;
 * the rest leave after `TOAST_MS`, and wait while the pointer is on them.
 */
@Component({
  selector: 'tg-notices',
  template: `
    @if (budget.notices().length || notices.toasts().length) {
      <div class="nt-stack" role="status" aria-live="polite">
        @for (n of budget.notices(); track $index; let i = $index) {
          <div class="nt" data-tone="fail" animate.leave="nt-out">
            <span class="nt-dot" aria-hidden="true"></span>
            <span class="nt-text"><b>{{ n }}</b></span>
            <button class="nt-act" (click)="ui.openSettings('budget')">{{ t('notice.budget') }}</button>
            <button class="nt-x" (click)="budget.dismiss(i)" [attr.aria-label]="t('shell.dismissNotice')"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
          </div>
        }
        @for (x of notices.toasts(); track x.id) {
          <div class="nt" [attr.data-tone]="x.tone" animate.leave="nt-out" (mouseenter)="notices.hold(x.id)" (mouseleave)="notices.release(x.id)" (focusin)="notices.hold(x.id)" (focusout)="notices.release(x.id)">
            @if (x.agent) { <img class="nt-logo" [src]="'agents/' + x.agent + '.svg'" alt="" width="18" height="18" /> } @else { <span class="nt-dot" aria-hidden="true"></span> }
            <span class="nt-text"><b>{{ x.title }}</b>@if (x.sub) { <span>{{ x.sub }}</span> }</span>
            @if (x.action) { <button class="nt-act" (click)="act(x)">{{ x.action.label }}</button> }
            <button class="nt-x" (click)="notices.dismiss(x.id)" [attr.aria-label]="t('shell.dismissNotice')"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
          </div>
        }
      </div>
    }
  `,
})
export class Notices {
  protected readonly budget = inject(BudgetService);
  protected readonly notices = inject(NoticesService);
  protected readonly ui = inject(UiService);
  protected readonly t = t;

  protected act(x: Toast): void {
    x.action?.run();
    this.notices.dismiss(x.id);
  }
}
