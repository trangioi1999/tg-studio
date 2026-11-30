import { Component, computed, effect, inject, untracked } from '@angular/core';
import { AGENT_META } from '../../services/agents/agent-meta';
import { RunsService } from '../../services/runs/runs.service';
import { Tab, WorkspaceService, tabKey } from '../../services/workspace.service';
import { CodeEditor } from '../editor/code-editor';
import { FileIcon } from '../../shared/ui/file-icon';
import { SourceViewer } from '../editor/source-viewer';
import { UiService } from '../../services/app/ui.service';

/** While an agent edits, file and diff reloads wait this long to batch several edits. */
const REFRESH_BATCH_MS = 1500;

/** The Tệp tab of the side panel: files and editors in tabs. Reviews live in the Thay đổi tab. */
@Component({
  selector: 'tg-workbench',
  imports: [CodeEditor, FileIcon, SourceViewer],
  template: `
    <div class="tabs" role="tablist" aria-label="Tab đang mở">
      <button class="icon-btn tabs-tool" [class.on]="ui.filesShown()" [attr.aria-pressed]="ui.filesShown()" aria-label="Cây tệp"
        [title]="ui.filesShown() ? 'Ẩn cây tệp' : 'Hiện cây tệp'" (click)="ui.filesOpen.set(!ui.filesShown())">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
      </button>
      @for (t of openTabs(); track key(t)) {
        <div class="tab" role="tab" [class.active]="key(t) === workspace.activeKey()" [class.preview]="key(t) === workspace.previewKey()"
          [attr.aria-selected]="key(t) === workspace.activeKey()" [style.--agent]="colorOf(t)" (auxclick)="$event.button === 1 && workspace.close(key(t))">
          <button class="tab-open" [title]="tooltip(t)" (click)="workspace.activeKey.set(key(t)); selectRunOf(t)" (dblclick)="workspace.pin(key(t))">
            <tg-file-icon [name]="$any(t).path" />
            <span class="ellipsis">{{ title(t) }}</span>
            @if (pendingIn(t)) { <span class="agent-dot" aria-label="Agent có sửa tệp này, chưa commit"></span> }
          </button>
          <button class="tab-close" [attr.aria-label]="'Đóng ' + title(t)" (click)="workspace.close(key(t))"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
        </div>
      }
    </div>
    <div class="stage">
      @if (activeView(); as v) {
        @switch (v.tab.kind) {
          @case ('source') {
            <tg-source-viewer [root]="$any(v.tab).root" [path]="$any(v.tab).path" />
          }
          @case ('file') {
            @if (v.run) {
              <tg-code-editor [runId]="v.run.id" [agent]="v.run.agent" [running]="v.run.status === 'running'" [path]="$any(v.tab).path" />
            }
          }
        }
      } @else {
        <div class="empty">
          <p>Chưa mở tệp nào.</p>
          <p class="dim">Chọn một tệp trong cây tệp để xem, hoặc giao việc ở ô chat bên trái. Khi agent sửa code, tệp nó đang làm sẽ tự mở ở đây.</p>
        </div>
      }
    </div>
  `,
})
export class Workbench {
  protected readonly workspace = inject(WorkspaceService);
  private readonly runs = inject(RunsService);
  protected readonly ui = inject(UiService);
  protected readonly key = tabKey;

  protected readonly selectedTask = computed(() => {
    const r = this.runs.selected();
    return r?.task ? r : null;
  });

  /** Files only: a review opened before (or kept in a stash) shows in the Thay đổi tab. */
  protected readonly openTabs = computed(() => this.workspace.tabs().filter((t) => t.kind === 'file' || t.kind === 'source'));

  protected readonly activeView = computed(() => {
    const tab = this.workspace.active();
    if (!tab || (tab.kind !== 'file' && tab.kind !== 'source')) return null;
    const run = tab.kind === 'file' ? (this.runs.runs().find((r) => r.id === tab.runId) ?? null) : null;
    return { tab, run };
  });

  constructor() {
    // Keep the selected task's files and diffs fresh: on selection, on status change,
    // and whenever one of its tool calls finishes writing.
    // A question changes nothing, so it has nothing to load. While the agent edits, reloads are
    // batched (git on a large repository is not free); a finished turn reloads at once.
    let timer: ReturnType<typeof setTimeout> | null = null;
    effect(() => {
      const r = this.selectedTask();
      if (!r || r.perm === 'read') return;
      const running = r.status === 'running';
      r.task;
      const a = this.runs.activity()[r.id];
      if (a && !(a.editing && a.done)) return;
      untracked(() => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          void this.workspace.refresh(r.id);
        }, running ? REFRESH_BATCH_MS : 0);
      });
    });
    // Follow the agent: open the file it touches, if the user has not opted out.
    effect(() => {
      const r = this.selectedTask();
      const a = r ? this.runs.activity()[r.id] : null;
      if (!r || !a || r.status !== 'running' || !this.workspace.follow()) return;
      untracked(() => {
        const rel = this.workspace.relative(r.id, a.path);
        // Following is not the user's open: the panel stays on its tab.
        if (rel) this.workspace.open({ kind: 'file', runId: r.id, path: rel }, { preview: true, quiet: true });
      });
    });
    // A task that finished with changes opens its first changed file once.
    const opened = new Set<string>();
    effect(() => {
      const r = this.selectedTask();
      const diffs = r ? this.workspace.diffs()[r.id] : undefined;
      if (!r || !diffs?.length || opened.has(r.id)) return;
      opened.add(r.id);
      untracked(() => {
        if (this.workspace.tabs().some((t) => t.kind === 'file' && t.runId === r.id)) return;
        const first = diffs.find((f) => f.status !== 'D' && !f.binary);
        if (first) this.workspace.open({ kind: 'file', runId: r.id, path: first.path }, { quiet: true });
      });
    });
    // Runs whose worktree was dropped close their tabs.
    effect(() => {
      const gone = this.runs.runs().filter((r) => !r.task).map((r) => r.id);
      untracked(() => gone.forEach((id) => this.workspace.closeRun(id)));
    });
  }

  protected title(t: Tab): string {
    return t.kind === 'file' || t.kind === 'source' ? (t.path.split('/').pop() ?? t.path) : '';
  }

  protected tooltip(t: Tab): string {
    const preview = tabKey(t) === this.workspace.previewKey() ? '\nXem trước: bấm đúp để giữ tab' : '';
    if (t.kind === 'source') return `${t.path}\nChỉ đọc${preview}`;
    if (t.kind !== 'file') return '';
    const prompt = this.runs.runs().find((r) => r.id === t.runId)?.prompt;
    return [t.path, prompt ? `Task: ${prompt}` : null].filter(Boolean).join('\n') + preview;
  }

  protected colorOf(t: Tab): string | null {
    if (t.kind !== 'file') return null;
    const r = this.runs.runs().find((x) => x.id === t.runId);
    return r ? AGENT_META[r.agent].color : null;
  }

  protected pendingIn(t: Tab): boolean {
    return t.kind === 'file' && !!(this.workspace.diffs()[t.runId] ?? []).some((f) => f.path === t.path && f.hunks.length);
  }

  protected selectRunOf(t: Tab): void {
    if (t.kind === 'file' && this.runs.selectedId() !== t.runId) this.runs.selectedId.set(t.runId);
  }
}
