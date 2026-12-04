import { EmptyState } from '../shared/ui/empty-state';
import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { ProgressPanel } from '../features/chat/progress/progress-panel';
import { Compare } from '../features/compare/compare';
import { DiffViewer } from '../features/changes/diff-viewer';
import { Explorer } from '../features/files/explorer';
import { FileIcon } from '../shared/ui/file-icon';
import { tabKey } from '../services/workspace.service';
import { Terminal } from '../features/workbench/terminal';
import { Workbench } from '../features/workbench/workbench';
import { Splitter } from '../shared/ui/splitter';
import { PanelTab, SIDE_COMPACT_PX, UiService } from '../services/app/ui.service';
import { RunsService } from '../services/runs/runs.service';
import { WorkspaceService } from '../services/workspace.service';
import { I18nKey, t } from '../i18n/translate';

/**
 * Beside the chat: three tabs (the conversation's progress, its changes, the files) over a
 * Terminal | Log drawer. Panes are hidden, not removed, so the tree keeps its folds, the editor
 * its tabs, and the Workbench keeps the selected run's files and diffs fresh.
 */
@Component({
  selector: 'tg-side-panel',
  imports: [Compare, DiffViewer, EmptyState, Explorer, FileIcon, ProgressPanel, Splitter, Terminal, Workbench],
  host: { '[class.compact]': 'ui.sideCompact()', '(keydown.escape)': 'escape($event)' },
  template: `
    <tg-splitter class="split-edge" pane="side" target="parent" [grow]="-1" />
    <div class="sp-tabs" role="tablist" aria-label="Panel">
      @for (tab of tabs; track tab.id) {
        <button class="sp-tab" role="tab" [id]="'sp-tab-' + tab.id" [attr.aria-controls]="'sp-pane-' + tab.id"
          [attr.aria-selected]="ui.panelTab() === tab.id" [attr.tabindex]="ui.panelTab() === tab.id ? 0 : -1"
          (click)="ui.panelTab.set(tab.id)" (keydown.arrowRight)="step(1)" (keydown.arrowLeft)="step(-1)">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="tab.icon"/></svg>
          <span>{{ t(tab.label) }}</span>
          @if (count(tab.id); as n) { @for (c of [n]; track c) { <span class="sp-n badge mo-bump">{{ c }}</span> } }
        </button>
      }
    </div>
    <div class="sp-pane" id="sp-pane-progress" data-pane="progress" role="tabpanel" aria-labelledby="sp-tab-progress" [hidden]="ui.panelTab() !== 'progress'">
      <tg-progress-panel />
    </div>
    <div class="sp-pane" id="sp-pane-changes" data-pane="changes" role="tabpanel" aria-labelledby="sp-tab-changes" [hidden]="ui.panelTab() !== 'changes'">
      @if (selectedTask(); as r) {
        @if (groupSize() > 1) {
          <div class="sp-bar">
            <button class="btn ghost sm" [attr.aria-pressed]="comparing()" (click)="ui.compareGroup.set(comparing() ? null : r.group)">
              {{ comparing() ? t('shell.thisVersionChanges') : t('shell.compareVersions', { n: groupSize() }) }}
            </button>
          </div>
        }
        @if (comparing()) {
          <tg-compare [group]="r.group!" (review)="workspace.open({ kind: 'changes', runId: $event })" />
        } @else {
          <tg-diff-viewer [runId]="r.id" [agent]="r.agent" [running]="r.status === 'running'" [suggestion]="commitSuggestion(r.prompt)" />
        }
      } @else {
        <tg-empty-state pose="love" [title]="t('code.chg.emptyTitle')" [desc]="t('shell.noChanges')" />
      }
    </div>
    <div class="sp-pane sp-files" id="sp-pane-files" data-pane="files" role="tabpanel" aria-labelledby="sp-tab-files" [hidden]="ui.panelTab() !== 'files' && !code()">
      <div class="side-files" [class.hidden]="!code() && !ui.filesShown()">
        @if (code()) {
          <!-- Board Code: the tree or the conversation's changed files. -->
          <div class="cv-seg" role="tablist" [attr.aria-label]="t('code.cv.navLabel')">
            <button role="tab" [class.on]="nav() === 'files'" [attr.aria-selected]="nav() === 'files'" (click)="nav.set('files')">{{ t('code.cv.files') }}</button>
            <button role="tab" [class.on]="nav() === 'changes'" [attr.aria-selected]="nav() === 'changes'" (click)="nav.set('changes')">{{ t('code.cv.changes', { n: changed().length }) }}</button>
          </div>
        }
        <tg-explorer [class.hidden]="code() && nav() === 'changes'" />
        @if (code() && nav() === 'changes') {
          <div class="cv-changed">
            @if (selectedTask(); as r) {
              @for (f of changed(); track f.path) {
                <button class="cv-file" [class.on]="isOpen(r.id, f.path)" [disabled]="f.status === 'D' || f.binary" [title]="f.path" (click)="f.own ? workspace.openSource(f.path) : openFile(r.id, f.path)">
                  <tg-file-icon [name]="f.path" />
                  <span class="ellipsis">{{ base(f.path) }}</span>
                  <span class="mono cv-st" [attr.data-st]="f.status">{{ f.status }}</span>
                </button>
              } @empty {
                <p class="dim cv-none">{{ t('code.cv.noChanges') }}</p>
              }
            } @else {
              <p class="dim cv-none">{{ t('code.cv.noChanges') }}</p>
            }
          </div>
        }
      </div>
      <tg-splitter pane="files" [class.hidden]="!code() && !ui.filesShown()" />
      <tg-workbench class="side-work" />
    </div>
    <tg-terminal class="sp-drawer" />
  `,
})
export class SidePanel {
  protected readonly ui = inject(UiService);
  protected readonly workspace = inject(WorkspaceService);
  private readonly runs = inject(RunsService);
  protected readonly t = t;
  protected readonly tabs: { id: PanelTab; label: I18nKey; icon: string }[] = [
    { id: 'progress', label: 'shell.tabProgress', icon: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01' },
    { id: 'changes', label: 'shell.tabChanges', icon: 'M12 3v12M6 9h12M6 21h12' },
    { id: 'files', label: 'shell.tabFiles', icon: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5' },
  ];

  protected readonly selectedTask = computed(() => {
    const r = this.runs.selected();
    return r?.task ? r : null;
  });
  protected readonly groupSize = computed(() => {
    const g = this.selectedTask()?.group;
    return g ? this.runs.groupRuns(g).length : 0;
  });
  /** The Thay đổi tab compares the selected run's parallel group. */
  protected readonly comparing = computed(() => {
    const g = this.selectedTask()?.group;
    return !!g && this.groupSize() > 1 && this.ui.compareGroup() === g;
  });
  /** The Code view (board `Code`) lays the Tệp pane and the terminal over the whole width. */
  protected readonly code = computed(() => this.ui.view() === 'code');
  /** Its file column: the project's tree, or the files the selected run changed. */
  protected readonly nav = signal<'files' | 'changes'>('files');
  /** The agent's changes, then the user's own uncommitted files (the same list as Thay đổi). */
  protected readonly changed = computed(() => {
    const r = this.selectedTask();
    if (!r) return [];
    const agent = (this.workspace.diffs()[r.id] ?? []).map((f) => ({ path: f.path, status: f.status, binary: f.binary, own: false }));
    const seen = new Set(agent.map((f) => f.path));
    const own = (this.workspace.own()[r.id] ?? []).filter((f) => !seen.has(f.path)).map((f) => ({ path: f.path, status: f.status, binary: false, own: true }));
    return [...agent, ...own];
  });

  protected base(path: string): string {
    return path.split('/').pop() ?? path;
  }

  protected isOpen(runId: string, path: string): boolean {
    return this.workspace.activeKey() === tabKey({ kind: 'file', runId, path });
  }

  protected openFile(runId: string, path: string): void {
    this.workspace.open({ kind: 'file', runId, path }, { preview: true });
  }

  protected count(tab: PanelTab): number {
    if (tab === 'changes') {
      return this.changed().length;
    }
    return 0;
  }

  /** Arrow keys move between tabs, as in any tab list. */
  protected step(by: 1 | -1): void {
    const i = this.tabs.findIndex((t) => t.id === this.ui.panelTab());
    const next = this.tabs[(i + by + this.tabs.length) % this.tabs.length];
    this.ui.panelTab.set(next.id);
    queueMicrotask(() => document.getElementById(`sp-tab-${next.id}`)?.focus());
  }

  /** First line of the request, as a commit subject. */
  protected commitSuggestion(prompt: string): string {
    const line = prompt.trim().split('\n')[0].trim();
    return line.length > 72 ? `${line.slice(0, 71).trimEnd()}…` : line;
  }

  constructor() {
    // Opening the Code view's change list reads the run's changes again (a question run is not
    // refreshed as it works, and the user may have edited files elsewhere).
    effect(() => {
      const r = this.selectedTask();
      if (r && this.code() && this.nav() === 'changes') untracked(() => void this.workspace.refresh(r.id));
    });
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(([e]) => {
        // Closed, the panel measures 0: keep the last real width.
        const w = e.contentRect.width;
        if (w > 0) this.ui.sideCompact.set(w < SIDE_COMPACT_PX);
      });
      ro.observe(el);
      destroy.onDestroy(() => ro.disconnect());
    });
  }

  /** Esc closes the panel, unless it belongs to the editor or a field. */
  protected escape(e: Event): void {
    const t = e.target as HTMLElement | null;
    if (e.defaultPrevented || t?.closest('input, textarea, select, [contenteditable], .monaco-editor, .xterm')) return;
    this.ui.sideOpen.set(false);
  }
}
