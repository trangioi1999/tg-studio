import { Component, inject } from '@angular/core';
import { BudgetService } from '../services/usage/budget.service';
import { t } from '../i18n/translate';

/** Budget warnings, floating at the bottom right over every screen until dismissed. */
@Component({
  selector: 'tg-notices',
  template: `
    @if (budget.notices().length) {
      <div class="notices" role="status">
        @for (n of budget.notices(); track $index; let i = $index) {
          <div class="notice"><span>{{ n }}</span><button class="btn ghost sm" (click)="budget.dismiss(i)" [attr.aria-label]="t('shell.dismissNotice')"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button></div>
        }
      </div>
    }
  `,
})
export class Notices {
  protected readonly budget = inject(BudgetService);
  protected readonly t = t;
}
