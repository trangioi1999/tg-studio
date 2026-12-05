import { Component, computed, inject } from '@angular/core';
import { ElementRef, effect, viewChild } from '@angular/core';
import { AgentMenu } from './agent-menu';
import { Approvals } from '../dock/approvals';
import { DockMascot } from '../dock/dock-mascot';
import { LiveStatus } from '../dock/live-status';
import { CommandMenu } from './command-menu';
import { ContextChip } from './context-chip';
import { GitSetup } from './git-setup';
import { PermMenu } from './perm-menu';
import { PipelineSteps } from './pipeline-steps';
import { PlaceMenu } from './place-menu';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** The box that hands out work, with who works, what it may do and where. */
@Component({
  selector: 'tg-composer',
  imports: [AgentMenu, Approvals, CommandMenu, ContextChip, DockMascot, GitSetup, LiveStatus, PermMenu, PipelineSteps, PlaceMenu],
  template: `
@if (chat.resumeCard(); as rc) {
  <!-- Board ResumeChat: how a closed session continues, as three radio cards above the composer. -->
  <section class="rs-card" [attr.aria-label]="t('chat.resume.ended')">
    <div class="rs-head"><b>{{ t('chat.resume.ended') }}</b><span class="rs-turns">{{ t('chat.resume.turns', { n: rc.turns }) }}@if (rc.long) { · {{ t('chat.resume.long') }} }</span></div>
    <div class="rs-modes" role="radiogroup" [attr.aria-label]="t('chat.resume.ended')">
      @for (m of modes(); track m.id) {
        <button type="button" role="radio" class="rs-mode" [attr.aria-checked]="chat.resumeMode() === m.id" [title]="t(m.tip)" (click)="chat.resumePick.set(m.id)">
          <span class="rs-top"><span class="rs-radio" aria-hidden="true"></span><b>{{ t(m.title) }}</b>@if (m.id === suggested()) { <span class="rs-tag">{{ t('chat.resume.suggested') }}</span> }</span>
          <span class="rs-desc">{{ t(m.desc, { n: rc.recapTokens }) }}</span>
        </button>
      }
    </div>
  </section>
}
<section class="cx" [class.big]="!chat.run()" [class.dropping]="chat.dragging()" [attr.aria-label]="t('chat.composer.label')"
  (dragover)="chat.onDragOver($event)" (dragleave)="chat.dragging.set(false)" (drop)="chat.onDrop($event)">
  <!-- One moving Tegi per screen: while an approval is open, Tegi is the one in its card (board ChatDark); a plan card (board AskOnly) or the resume choice (board ResumeChat) hides it too. -->
  @if (chat.run()?.permissions?.length || chat.childApprovals().length) { <tg-approvals /> }
  @else {
    @if (chat.run() && !chat.proposalShown() && !chat.resumeCard()) { <tg-dock-mascot [away]="!chat.atBottom()" /> }
    <tg-live-status />
  }
  @if (chat.scopeShown(); as scope) {
    <div class="cmp-scope dim">{{ t('chat.composer.inFolder') }} <code>{{ scope }}/</code>
      @if (!chat.run()) { <button class="link" (click)="chat.threads.draftScope.set(null)">{{ t('chat.composer.clearScope') }}</button> }
    </div>
  }
  <tg-command-menu />
  @if (chat.currentQueue().length) {
    <ul class="cx-queue" [attr.aria-label]="t('chat.queue.label')">
      @for (q of chat.currentQueue(); track $index) {
        <li class="cx-queue-item">
          <span class="cx-queue-badge">{{ t('chat.queue.label') }} {{ $index + 1 }}</span>
          <span class="cx-queue-text ellipsis" [title]="q.text">{{ q.text }}</span>
          <button type="button" class="cx-queue-now" [attr.aria-label]="t('chat.queue.sendNow')" [title]="t('chat.queue.sendNow')" (click)="chat.sendQueuedNow($index)">{{ t('chat.queue.sendNowLabel') }}</button>
          <button type="button" class="cx-queue-btn" [attr.aria-label]="t('chat.queue.edit')" [title]="t('chat.queue.edit')" (click)="chat.editQueued($index)">
            <svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
          </button>
          <button type="button" class="cx-queue-btn" [attr.aria-label]="t('chat.queue.remove')" [title]="t('chat.queue.remove')" (click)="chat.removeQueued($index)">
            <svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>
          </button>
        </li>
      }
    </ul>
  }
  @if (chat.attachments().length) {
    <ul class="cmp-attach" [attr.aria-label]="t('chat.composer.attachments')">
      @for (a of chat.attachments(); track a.id) {
        <li class="attach-item" [class.image]="a.image" [title]="a.name">
          @if (a.url) { <img [src]="a.url" [alt]="a.name" /> }
          @else { <span class="attach-name"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>{{ a.name }}</span> }
          <button class="attach-x" [attr.aria-label]="t('chat.composer.removeFile', { name: a.name })" [title]="t('chat.composer.remove')" (click)="chat.removeAttachment(a.id)"><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
        </li>
      }
    </ul>
  }
  <label class="sr-only" for="prompt">{{ t('chat.composer.promptLabel') }}</label>
  <textarea id="prompt" #box [rows]="chat.run() ? 2 : 3" [placeholder]="chat.placeholder()"
    [value]="chat.prompt()" (input)="chat.onInput($any($event.target))"
    (click)="chat.caret.set($any($event.target).selectionStart)" (keyup)="chat.onKeyUp($any($event))"
    [attr.aria-controls]="chat.cmdMenu() ? 'cmd-list' : null" [attr.aria-expanded]="!!chat.cmdMenu()"
    (keydown)="chat.onKeyDown($any($event))" (paste)="chat.onPaste($event)"></textarea>
  <div class="cx-row">
    <input #picker type="file" multiple hidden (change)="pick(picker)" />
    <span class="pop-anchor">
      <button class="cx-ib cx-plus" [class.open]="chat.menu() === 'plus'" [attr.aria-label]="t('chat.composer.add')" [attr.data-tip]="t('chat.composer.add')" aria-haspopup="true" [attr.aria-expanded]="chat.menu() === 'plus'" (click)="chat.toggleMenu('plus')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
      @if (chat.menu() === 'plus') {
        <div class="pop plus-pop" role="menu" [attr.aria-label]="t('chat.composer.addMenu')" (keydown.escape)="chat.menu.set(null)">
          <button role="menuitem" class="opt" (click)="chat.menu.set(null); picker.click()">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.5l-8.6 8.6a5 5 0 0 1-7-7l8.5-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg>
            <span class="grow">{{ t('chat.composer.attach') }}</span>
          </button>
          <button role="menuitem" class="opt" (click)="chat.startCommand()">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 4 8 20"/></svg>
            <span class="grow">{{ t('chat.composer.command') }} <span class="mono dim">/</span></span>
          </button>
        </div>
      }
    </span>
    <tg-agent-menu />
    <tg-perm-menu />
    @if (chat.perm() !== 'read' && !chat.run()?.task) {
      <tg-place-menu />
    }
    @if (!chat.run() && chat.team() === 'single' && chat.choices().length > 1) {
      <button class="cx-chip cx-compare" [title]="t('chat.composer.compareTip')" (click)="chat.setTeam('parallel')">+ {{ t('chat.composer.compareWith') }}</button>
    }
    @if (chat.team() === 'pipeline') {
      <button class="cx-ib" [class.open]="chat.editSteps()" [attr.aria-pressed]="chat.editSteps()" [attr.aria-label]="stepsTip()" [attr.data-tip]="stepsTip()" (click)="chat.editSteps.set(!chat.editSteps())">
        @if (chat.editSteps()) { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> }
        @else { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg> }
      </button>
    }
    <span class="cx-end">
    <tg-context-chip />
    @if (chat.run()?.status === 'running') {
      @if (chat.canQueue()) {
        <button class="cx-send queue" [attr.aria-label]="t('chat.queue.add')" [attr.data-tip]="t('chat.queue.add')" (click)="chat.enqueue()"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
      }
      <button class="cx-send stop" [attr.aria-label]="t('chat.composer.stop')" [attr.data-tip]="t('chat.composer.stop')" (click)="chat.runs.stop(chat.run()!.id)"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg></button>
    } @else {
      <button class="cx-send" [attr.aria-label]="t('chat.composer.send')" [attr.data-tip]="t('chat.composer.send')" [disabled]="!chat.canRun()" (click)="chat.send()"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
    }
    </span>
  </div>
</section>
@if (chat.team() === 'pipeline') {
  <tg-pipeline-steps />
}
<tg-git-setup />
@if (chat.dirtyWarning(); as n) {
  <div class="cmp-card warn" role="alert">
    <span>{{ t('chat.composer.dirty', { n }) }}</span>
    <span class="permission-actions">
      <button class="btn ghost sm" (click)="chat.dirtyWarning.set(null)">{{ t('common.cancel') }}</button>
      <button class="btn primary sm" (click)="chat.sendAnyway()">{{ t('chat.composer.continue') }}</button>
    </span>
  </div>
}
@if (chat.perm() === 'auto' && (chat.run()?.task ? chat.run()?.place === 'direct' : chat.effectivePlace() === 'direct')) {
  <p class="cmp-hint warn-text">{{ t('chat.composer.autoDirect') }}</p>
}
@if (chat.blocked(); as b) { @if (chat.prompt().trim() || chat.run()?.status !== 'running') { <p class="dim cmp-hint">{{ b }}</p> } }
@else if (chat.loginHint(); as h) { <p class="cmp-hint warn-text">{{ h }}</p> }
@if (chat.error()) { <p class="error-text cmp-hint">{{ chat.error() }}</p> }
  `,
})
export class Composer {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  /** The modes the closed session offers: compact only where Claude can run `/compact`. */
  protected readonly modes = computed(() => {
    const all = [
      { id: 'resume', title: 'chat.resume.resumeTitle', desc: 'chat.resume.resumeDesc', tip: 'chat.resume.resumeTip' },
      { id: 'compact', title: 'chat.resume.compactTitle', desc: 'chat.resume.compactDesc', tip: 'chat.resume.compactTip' },
      { id: 'fresh', title: 'chat.resume.freshTitle', desc: 'chat.resume.freshDesc', tip: 'chat.resume.freshTip' },
    ] as const;
    return all.filter((m) => m.id !== 'compact' || this.chat.resumeChoice()?.canCompact);
  });
  /** What the app picks when the user does not: a fresh start for a long chat, else resume. */
  protected readonly suggested = computed(() => (this.chat.resumeChoice()?.long ? 'fresh' : 'resume'));
  protected readonly stepsTip = computed(() => (this.chat.editSteps() ? t('chat.composer.stepsDone') : t('chat.composer.stepsEdit')));
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');
  /** A picked command moves the caret in this box. */
  private readonly shareBox = effect(() => {
    this.chat.box = this.box()?.nativeElement ?? null;
  });

  protected pick(input: HTMLInputElement): void {
    void this.chat.addFiles(Array.from(input.files ?? []));
    input.value = '';
  }
}
