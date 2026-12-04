import { Component, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { t } from '../../i18n/translate';
import { ProjectSettingsForm } from '../../layout/project-settings';
import { UiService } from '../../services/app/ui.service';
import { ThreadsService } from '../../services/runs/threads.service';
import { WorkspaceService } from '../../services/workspace.service';
import { Page } from '../../shared/ui/page';
import { errorText } from '../../shared/utils/errors';
import { IS_MAC } from '../../shared/utils/keys';

/** A project's own page (board `ProjectSettings`), opened from its row in the sidebar. */
@Component({
  selector: 'tg-project-page',
  imports: [Page, ProjectSettingsForm],
  template: `
    @if (root(); as root) {
      <div class="page hk-page">
        <header class="hk-head">
          <span class="hk-folder" aria-hidden="true"><svg class="ic" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></span>
          <div class="hk-head-text">
            <h1>{{ name() }}</h1>
            <span class="mono" [title]="root">{{ sub() }}</span>
          </div>
          <span class="hk-head-actions">
            <button class="btn" type="button" (click)="reveal(root)">{{ t(isMac ? 'project.revealMac' : 'project.reveal') }}</button>
            <button class="btn hk-remove" type="button" [disabled]="!canForget()" [title]="canForget() ? '' : t('project.removeWhy')" (click)="forget(root)">{{ t('shell.forget') }}</button>
          </span>
        </header>
        @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }
        <tg-project-settings [root]="root" />
      </div>
    } @else {
      <tg-page [title]="t('settings.tab.project')"><div class="st-box st-empty"><h4>{{ t('settings.projectNone') }}</h4></div></tg-page>
    }
  `,
})
export class ProjectPage {
  protected readonly t = t;
  protected readonly isMac = IS_MAC;
  private readonly ui = inject(UiService);
  private readonly threads = inject(ThreadsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly backend = inject(AgentBackend);
  protected readonly error = signal<string | null>(null);
  protected readonly root = computed(() => this.ui.projectRoot() ?? (this.workspace.folder() || null));
  protected readonly name = computed(() => this.root()?.split(/[\\/]/).filter(Boolean).at(-1) ?? '');
  /** "~/code/tg-studio · main · Git repo": the branch and Git state are known for the open folder. */
  protected readonly sub = computed(() => {
    const root = this.root() ?? '';
    const p = this.workspace.project();
    const parts = [root];
    if (p && p.root === root) {
      if (p.git === 'ready') parts.push(p.branch ?? t('chat.home.detached'), t('project.gitRepo'));
      else parts.push(t(p.git === 'no_commits' ? 'chat.home.noCommitsShort' : 'chat.home.noRepoShort'));
    }
    return parts.join(' · ');
  });
  /** Same rule as the sidebar: only a project without conversations that is not open. */
  protected readonly canForget = computed(() => {
    const root = this.root();
    const p = this.threads.projects().find((x) => x.root === root);
    return !!root && root !== this.workspace.folder() && !!p && !p.threads.length;
  });

  protected async reveal(root: string): Promise<void> {
    this.error.set(null);
    try {
      await this.backend.revealFolder(root);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  protected forget(root: string): void {
    this.threads.forget(root);
    this.ui.screen.set('chat');
  }
}
