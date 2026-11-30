import { Component, inject } from '@angular/core';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** Makes a plain folder ready for code tasks: git init, a .gitignore and a first commit. */
@Component({
  selector: 'tg-git-setup',
  imports: [],
  template: `
@if (chat.needsGit(); as label) {
  @if (chat.gitPlan(); as plan) {
    <div class="cmp-card" role="group" [attr.aria-label]="t('chat.git.label')">
      <p>{{ t('chat.git.firstCommit', { n: plan.files }) }}</p>
      @if (plan.ignore.length) {
        <p class="dim">{{ t('chat.git.ignoreBefore') }} <code>.gitignore</code> {{ t('chat.git.ignoreAfter') }}</p>
        <pre class="mono ap-git-ignore">{{ plan.ignore.join('\\n') }}</pre>
      }
      @if (!chat.workspace.project()?.gitUser) {
        <input [attr.aria-label]="t('chat.git.nameLabel')" [placeholder]="t('chat.git.namePh')" [value]="chat.gitName()" (input)="chat.gitName.set($any($event.target).value)" />
        <input [attr.aria-label]="t('chat.git.emailLabel')" placeholder="Email" [value]="chat.gitEmail()" (input)="chat.gitEmail.set($any($event.target).value)" />
      }
      <div class="permission-actions">
        <button class="btn ghost sm" (click)="chat.gitPlan.set(null)">{{ t('common.cancel') }}</button>
        <button class="btn primary sm" [disabled]="chat.gitBusy()" (click)="chat.prepareGit()">{{ t('chat.git.agree') }}</button>
      </div>
    </div>
  } @else {
    <div class="cmp-hint"><button class="btn ghost sm" [disabled]="chat.gitBusy()" (click)="chat.planGit()">{{ label }}</button></div>
  }
}
  `,
})
export class GitSetup {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
}
