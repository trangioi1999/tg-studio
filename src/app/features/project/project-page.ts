import { Component, computed, inject } from '@angular/core';
import { t } from '../../i18n/translate';
import { ProjectSettingsForm } from '../../layout/project-settings';
import { UiService } from '../../services/app/ui.service';
import { ThreadsService } from '../../services/runs/threads.service';
import { WorkspaceService } from '../../services/workspace.service';
import { Page } from '../../shared/ui/page';

/** A project's own page (board `ProjectSettings`), opened from its row in the sidebar: path, then hooks. */
@Component({
  selector: 'tg-project-page',
  imports: [Page, ProjectSettingsForm],
  template: `
    @if (root(); as root) {
      <tg-page [title]="name()" [lead]="root + ' · ' + t('settings.leadProject')">
        <div pageActions>
          @if (canForget()) { <button class="btn sm" type="button" (click)="forget(root)">{{ t('shell.forget') }}</button> }
        </div>
        <div class="st-col"><tg-project-settings [root]="root" /></div>
      </tg-page>
    } @else {
      <tg-page [title]="t('settings.tab.project')"><div class="st-box st-empty"><h4>{{ t('settings.projectNone') }}</h4></div></tg-page>
    }
  `,
})
export class ProjectPage {
  protected readonly t = t;
  private readonly ui = inject(UiService);
  private readonly threads = inject(ThreadsService);
  private readonly workspace = inject(WorkspaceService);
  protected readonly root = computed(() => this.ui.projectRoot() ?? (this.workspace.folder() || null));
  protected readonly name = computed(() => this.root()?.split(/[\\/]/).filter(Boolean).at(-1) ?? '');
  /** Same rule as the sidebar: only a project without conversations that is not open. */
  protected readonly canForget = computed(() => {
    const root = this.root();
    const p = this.threads.projects().find((x) => x.root === root);
    return !!root && root !== this.workspace.folder() && !!p && !p.threads.length;
  });

  protected forget(root: string): void {
    this.threads.forget(root);
    this.ui.screen.set('chat');
  }
}
