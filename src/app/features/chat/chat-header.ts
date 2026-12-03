import { Component, computed, inject, signal } from '@angular/core';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { ConfirmService } from '../../services/app/confirm.service';
import { THREAD_STATUS_LABEL, ThreadsService } from '../../services/runs/threads.service';
import { WorkspaceService } from '../../services/workspace.service';
import { withoutAttachments } from '../../shared/utils/attachments';
import { ChatState } from './chat.state';
import { t } from '../../i18n/translate';

/**
 * The row heading the chat (board `Chat`): agent, title and status of the conversation, its
 * Chat | Plan & notes tabs, then the folder and branch (click to type another path) and the `…` menu.
 */
@Component({
  selector: 'tg-chat-header',
  imports: [AgentAvatar],
  template: `
    <header class="ch-head">
      @if (chat.run(); as r) {
        <tg-agent-avatar [agent]="r.agent" [size]="18" />
        <h1 class="ch-title ellipsis" [title]="title()">{{ title() }}</h1>
        @if (status(); as s) { <span class="pill" [attr.data-status]="s">● {{ label[s] }}</span> }
        <div class="ch-tabs" role="tablist" [attr.aria-label]="t('chat.tabsLabel')">
          @for (tab of tabs; track tab.id) {
            <button role="tab" class="chat-tab" [class.active]="chat.tab() === tab.id" [attr.aria-selected]="chat.tab() === tab.id" (click)="chat.tab.set(tab.id)">{{ t(tab.label) }}</button>
          }
        </div>
      } @else {
        <h1 class="ch-title ellipsis">{{ workspace.folder() ? t('shell.newChat') : 'TG Studio' }}</h1>
      }
      <span class="spacer"></span>
      @if (workspace.folderError(); as e) { <span class="error-text ellipsis" role="alert" [title]="e">{{ e }}</span> }
      @if (editing()) {
        <form class="repo-edit" (submit)="$event.preventDefault(); apply()">
          <input class="mono" [attr.aria-label]="t('shell.workFolder')" [value]="draft()" (input)="draft.set($any($event.target).value)" (keydown.escape)="cancelEdit()" spellcheck="false" />
          <button class="btn primary sm" type="submit">{{ t('common.open') }}</button>
          <button class="btn ghost sm" type="button" (click)="cancelEdit()">{{ t('common.cancel') }}</button>
        </form>
      } @else if (workspace.folder()) {
        <button class="ch-where" [attr.aria-label]="t('shell.location')" (click)="startEdit()" [title]="workspace.repo()?.root ?? workspace.folder()">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          <span class="ellipsis">{{ workspace.repo()?.name ?? folderName() }}</span>
          @if (workspace.repo(); as repo) {
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9"/></svg>
            <b class="ellipsis">{{ repo.branch ?? t('shell.detachedHead') }}</b>
          } @else {
            <span class="tag warn">{{ t('shell.notGitRepo') }}</span>
          }
          @if (workspace.project()?.git === 'no_commits') { <span class="tag warn">{{ t('shell.noCommits') }}</span> }
        </button>
      }
      @if (chat.run(); as r) {
        <div class="tb-more">
          <button class="icon-btn" [attr.aria-label]="t('shell.chatActions')" [title]="t('shell.chatActions')" aria-haspopup="menu"
            [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>
          </button>
          @if (menuOpen()) {
            <div class="tb-menu-scrim" (pointerdown)="menuOpen.set(false)"></div>
            <div class="tb-menu" role="menu" [attr.aria-label]="t('shell.chatActions')" (keydown.escape)="menuOpen.set(false)">
              <button class="tb-menu-item" role="menuitem" (click)="ask(r.thread, $event)">{{ t('shell.deleteChatEllipsis') }}</button>
            </div>
          }
        </div>
      }
    </header>
  `,
})
export class ChatHeader {
  protected readonly chat = inject(ChatState);
  protected readonly workspace = inject(WorkspaceService);
  private readonly threads = inject(ThreadsService);
  private readonly confirm = inject(ConfirmService);
  protected readonly t = t;
  protected readonly label = THREAD_STATUS_LABEL;
  protected readonly tabs = [{ id: 'thread', label: 'chat.tabThread' }, { id: 'plan', label: 'chat.tabPlan' }] as const;
  protected readonly menuOpen = signal(false);
  protected readonly editing = signal(false);
  protected readonly draft = signal('');

  /** The conversation's title: the first line of its first request, as in the sidebar. */
  protected readonly title = computed(() => {
    const r = this.chat.run();
    if (!r) return '';
    return (this.threads.threads().find((th) => th.id === r.thread)?.title ?? withoutAttachments(r.prompt)).split('\n')[0];
  });
  protected readonly status = computed(() => {
    const id = this.chat.run()?.thread;
    return id ? (this.threads.threads().find((th) => th.id === id)?.status ?? null) : null;
  });
  protected readonly folderName = computed(() => this.workspace.folder().split(/[\\/]/).filter(Boolean).at(-1) ?? this.workspace.folder());

  /** Deleting goes through the confirmation dialog (board `ConfirmDelete`); focus returns to `…`. */
  protected ask(id: string, e: Event): void {
    const spec = this.threads.removeConfirm(id);
    const more = (e.currentTarget as HTMLElement).closest('.tb-more')?.querySelector<HTMLElement>('button');
    this.menuOpen.set(false);
    if (spec) this.confirm.ask(spec, more ?? null);
  }

  protected startEdit(): void {
    this.draft.set(this.workspace.folder());
    this.editing.set(true);
  }

  protected cancelEdit(): void {
    this.editing.set(false);
    this.workspace.folderError.set(null);
  }

  protected async apply(): Promise<void> {
    // A failed path stays in the box so it can be corrected.
    if (await this.workspace.setFolder(this.draft())) this.editing.set(false);
  }
}
