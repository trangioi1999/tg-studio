import { EmptyState } from '../shared/ui/empty-state';
import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject } from '@angular/core';
import { AgentLanes } from '../features/agents/agent-lanes';
import { Compare } from '../features/compare/compare';
import { DiffViewer } from '../features/changes/diff-viewer';
import { Explorer } from '../features/files/explorer';
import { logSections } from '../features/workbench/log-sections';
import { Terminal } from '../features/workbench/terminal';
import { Workbench } from '../features/workbench/workbench';
import { Splitter } from '../shared/ui/splitter';
import { PanelTab, SIDE_COMPACT_PX, UiService } from '../services/app/ui.service';
import { RunsService } from '../services/runs/runs.service';
import { WorkspaceService } from '../services/workspace.service';
import { I18nKey, t } from '../i18n/translate';

/**
 * Beside the chat: three tabs (the conversation's agents, its changes, the files) over a
 * Terminal | Log drawer. Panes are hidden, not removed, so the tree keeps its folds, the editor
 * its tabs, and the Workbench keeps the selected run's files and diffs fresh.
 */
@Component({
  selector: 'tg-side-panel',
  imports: [AgentLanes, Compare, DiffViewer, EmptyState, Explorer, Splitter, Terminal, Workbench],
  host: { '[class.compact]': 'ui.sideCompact()', '(keydown.escape)': 'escape($event)' },
  template: `
    <tg-splitter class="split-edge" pane="side" target="parent" [grow]="-1" />
    <div class="sp-tabs" role="tablist" aria-label="Panel">
      @for (tab of tabs; track tab.id) {
        <button class="sp-tab" role="tab" [id]="'sp-tab-' + tab.id" [attr.aria-controls]="'sp-pane-' + tab.id"
          [attr.aria-selected]="ui.panelTab() === tab.id" [attr.tabindex]="ui.panelTab() === tab.id ? 0 : -1"
          (click)="ui.panelTab.set(tab.id)" (keydown.arrowRight)="step(1)" (keydown.arrowLeft)="step(-1)">
          <span>{{ t(tab.label) }}</span>
          @if (count(tab.id); as n) { @for (c of [n]; track c) { <span class="sp-n mo-bump">{{ c }}</span> } }
        </button>
      }
    </div>
    <div class="sp-pane" id="sp-pane-agents" data-pane="agents" role="tabpanel" aria-labelledby="sp-tab-agents" [hidden]="ui.panelTab() !== 'agents'">
      <tg-agent-lanes />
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
    <div class="sp-pane sp-files" id="sp-pane-files" data-pane="files" role="tabpanel" aria-labelledby="sp-tab-files" [hidden]="ui.panelTab() !== 'files'">
      <tg-explorer class="side-files" [class.hidden]="!ui.filesShown()" />
      <tg-splitter pane="files" [class.hidden]="!ui.filesShown()" />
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
  protected readonly tabs: { id: PanelTab; label: I18nKey }[] = [
    { id: 'agents', label: 'shell.tabAgents' },
    { id: 'changes', label: 'shell.tabChanges' },
    { id: 'files', label: 'shell.tabFiles' },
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
  private readonly agents = computed(() => logSections(this.runs.runs(), this.runs.selected()?.thread).length);

  protected count(tab: PanelTab): number {
    if (tab === 'agents') return this.agents();
    if (tab === 'changes') {
      const r = this.selectedTask();
      return r ? (this.workspace.diffs()[r.id]?.length ?? 0) : 0;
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
