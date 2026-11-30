import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AGENT_META } from '../../services/agents/agent-meta';
import { RunsService } from '../../services/runs/runs.service';
import { ThreadsService } from '../../services/runs/threads.service';
import { KEYS } from '../../shared/utils/keys';
import { WorkspaceService, tabKey } from '../../services/workspace.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { FileIcon } from '../../shared/ui/file-icon';
import { t } from '../../i18n/translate';

interface Row {
  key: string;
  depth: number;
  name: string;
  path: string;
  dir: boolean;
  /** Folders only: whether its children show. */
  open: boolean;
  status: string | null;
  here: boolean;
}

/** The selected task's worktree as a tree; files the agent changed carry its colour and M/A. */
@Component({
  selector: 'tg-explorer',
  imports: [AgentAvatar, FileIcon],
  template: `
    <div class="panel-head">
      <span class="label">{{ t('code.files.title') }}</span>
      <span class="spacer"></span>
      @if (run(); as r) {
        <div class="segmented" role="group" [attr.aria-label]="t('code.files.viewOf')">
          <button [class.active]="view() === 'project'" [attr.aria-pressed]="view() === 'project'" (click)="choice.set('project')">{{ t('code.files.project') }}</button>
          <button [class.active]="view() === 'draft'" [attr.aria-pressed]="view() === 'draft'" (click)="choice.set('draft')">{{ t('code.files.draft') }}</button>
        </div>
        <tg-agent-avatar [agent]="r.agent" [size]="14" />
        @if (r.status === 'running' && view() === 'draft') {
          <button class="btn ghost sm" [class.on]="workspace.follow()" [attr.aria-pressed]="workspace.follow()" (click)="workspace.follow.set(!workspace.follow())" [title]="t('code.files.followTitle')">{{ t('code.files.follow') }}</button>
        }
      }
      @if (view() === 'project' && workspace.folder()) {
        <button class="btn ghost sm icon-btn" [attr.aria-label]="t('code.files.collapseAll')" [title]="t('code.files.collapseAll')" (click)="collapseAll()">⊟</button>
        <button class="btn ghost sm icon-btn" [attr.aria-label]="t('code.files.reload')" [title]="t('code.files.reload')" (click)="workspace.reloadProjectFiles()"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5"/></svg></button>
      }
    </div>
    @if (view() === 'draft' || workspace.folder()) {
      <div class="tree-filter">
        <input #f type="search" [value]="filter()" (input)="filter.set(f.value)" (keydown.escape)="filter.set('')"
          [placeholder]="t('code.files.filter')" [attr.aria-label]="t('code.files.filterLabel')" spellcheck="false" autocomplete="off" />
        <span class="kbd" [title]="t('code.files.quickOpen')">{{ keys.quickOpen }}</span>
      </div>
    }
    <div class="tree" role="tree" [attr.aria-label]="t('code.files.treeLabel')" [style.--agent]="color()">
      @if (view() === 'project') {
        @if (!workspace.folder()) {
          <div class="pad">
            <p class="dim">{{ t('code.files.noProject') }}</p>
            <button class="btn primary sm" (click)="workspace.pickFolder()">{{ t('code.files.openFolder') }}</button>
          </div>
        } @else if (workspace.projectFilesError(); as e) {
          <p class="error-text pad" role="alert">{{ e }}</p>
        } @else {
          @for (row of rows(); track row.key) {
            @if (row.dir) {
              <div class="tree-dir">
                <button class="tree-row" role="treeitem" [attr.aria-expanded]="row.open" [style.padding-left.px]="10 + row.depth * 12" (click)="toggle(row.path)">
                  <span class="twisty" aria-hidden="true">{{ row.open ? '▾' : '▸' }}</span>
                  <tg-file-icon [name]="row.name" [dir]="true" [open]="row.open" />
                  <span class="ellipsis">{{ row.name }}</span>
                </button>
                <button class="tl-add" [attr.aria-label]="t('code.files.newChatIn', { path: row.path })" [title]="t('code.files.newChatHere')" (click)="threads.newChat(workspace.folder(), row.path)">+</button>
              </div>
            } @else {
              <button class="tree-row" role="treeitem" [class.active]="row.key === activeKey()" [style.padding-left.px]="18 + row.depth * 12"
                [title]="row.path" (click)="workspace.openSource(row.path, true)" (dblclick)="workspace.openSource(row.path)">
                <tg-file-icon [name]="row.name" />
                <span class="ellipsis">{{ row.name }}</span>
              </button>
            }
          } @empty {
            <p class="dim pad">{{ filter() ? t('code.files.noMatch') : t('code.files.emptyFolder') }}</p>
          }
        }
      } @else if (run(); as r) {
        @if (workspace.refreshErrors()[r.id]; as e) {
          <p class="error-text pad" role="alert">{{ t('code.files.stale', { error: e }) }}</p>
        }
        @for (row of rows(); track row.key) {
          @if (row.dir) {
            <button class="tree-row" role="treeitem" [attr.aria-expanded]="row.open" [style.padding-left.px]="10 + row.depth * 12" (click)="toggle(row.path)">
              <span class="twisty" aria-hidden="true">{{ row.open ? '▾' : '▸' }}</span>
              <tg-file-icon [name]="row.name" [dir]="true" [open]="row.open" />
              <span class="ellipsis">{{ row.name }}</span>
            </button>
          } @else {
            <button class="tree-row" role="treeitem" [class.active]="row.key === activeKey()" [style.padding-left.px]="18 + row.depth * 12"
              [title]="row.path" (click)="open(r.id, row.path, true)" (dblclick)="open(r.id, row.path, false)">
              <tg-file-icon [name]="row.name" />
              <span class="ellipsis">{{ row.name }}</span>
              <span class="spacer"></span>
              @if (row.here) { <span class="agent-here">{{ hereLabel() }}</span> }
              @if (row.status) {
                <span class="agent-dot" aria-hidden="true"></span>
                <span class="file-status" [attr.data-status]="row.status">{{ row.status }}</span>
              }
            </button>
          }
        } @empty {
          <p class="dim pad">{{ filter() ? t('code.files.noMatch') : t('code.files.emptyDraft') }}</p>
        }
      }
    </div>
  `,
})
export class Explorer {
  protected readonly runs = inject(RunsService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly threads = inject(ThreadsService);
  protected readonly t = t;
  protected readonly keys = KEYS;
  /** Draft view: folders the user folded. A draft is small, so it starts unfolded. */
  protected readonly collapsed = signal(new Set<string>());
  /** Project view: folders the user unfolded. A project can be large, so it starts folded. */
  protected readonly expanded = signal(new Set<string>());
  /** Part of a path to match; while set, every folder with a match is unfolded. */
  protected readonly filter = signal('');
  /** The selected run, if it is a code task with a worktree. */
  protected readonly run = computed(() => {
    const r = this.runs.selected();
    return r?.task ? r : null;
  });
  /** Which files to show when a task is selected. Without a task only the project has files. */
  protected readonly choice = signal<'project' | 'draft'>('draft');
  protected readonly view = computed(() => (this.run() ? this.choice() : 'project'));
  protected readonly color = computed(() => (this.run() ? AGENT_META[this.run()!.agent].color : null));
  protected readonly activeKey = computed(() => this.workspace.activeKey());
  private readonly activity = computed(() => {
    const r = this.run();
    return r && r.status === 'running' ? (this.runs.activity()[r.id] ?? null) : null;
  });
  protected readonly hereLabel = computed(() => (this.activity()?.editing ? t('code.files.editing') : t('code.files.viewing')));

  protected readonly rows = computed<Row[]>(() => {
    const r = this.view() === 'draft' ? this.run() : null;
    const root = this.workspace.folder();
    const files = r ? (this.workspace.files()[r.id] ?? []) : this.workspace.projectFiles();
    const status = new Map(r ? (this.workspace.diffs()[r.id] ?? []).map((f) => [f.path, f.status]) : []);
    // Deleted files are not on disk but still belong in the tree.
    const q = this.filter().trim().toLowerCase();
    const all = [...new Set([...files, ...status.keys()])].filter((p) => !q || p.toLowerCase().includes(q)).sort(byFolderThenName);
    const draft = !!r;
    const expanded = this.expanded();
    const isOpen = (dir: string) => !!q || (draft ? !hidden.has(dir) : expanded.has(dir));
    const a = r ? this.activity() : null;
    const here = r && a ? this.workspace.relative(r.id, a.path) : null;
    const hidden = this.collapsed();
    const rows: Row[] = [];
    const seen = new Set<string>();
    for (const path of all) {
      const parts = path.split('/');
      let skip = false;
      for (let i = 0; i < parts.length - 1; i++) {
        const dir = parts.slice(0, i + 1).join('/');
        if (skip) break;
        if (!seen.has(dir)) {
          seen.add(dir);
          rows.push({ key: `d:${dir}`, depth: i, name: parts[i], path: dir, dir: true, open: isOpen(dir), status: null, here: false });
        }
        if (!isOpen(dir)) skip = true;
      }
      if (skip) continue;
      rows.push({
        key: tabKey(r ? { kind: 'file', runId: r.id, path } : { kind: 'source', root, path }), depth: parts.length - 1, name: parts.at(-1)!, path, dir: false, open: false,
        status: status.get(path) ?? null, here: path === here,
      });
    }
    return rows;
  });

  constructor() {
    // Reveal the open file: unfold the folders above it, then bring its row into view.
    effect(() => {
      const tab = this.workspace.active();
      const path = tab?.kind === 'source' || tab?.kind === 'file' ? tab.path : null;
      if (!path) return;
      untracked(() => {
        const dirs = ancestors(path);
        if (tab!.kind === 'source') {
          if (dirs.some((d) => !this.expanded().has(d))) this.expanded.set(new Set([...this.expanded(), ...dirs]));
        } else if (dirs.some((d) => this.collapsed().has(d))) {
          const next = new Set(this.collapsed());
          dirs.forEach((d) => next.delete(d));
          this.collapsed.set(next);
        }
        setTimeout(() => document.querySelector('.side-files .tree-row.active')?.scrollIntoView({ block: 'nearest' }));
      });
    });
  }

  protected toggle(dir: string): void {
    if (this.filter().trim()) return;
    if (this.view() === 'project') {
      const next = new Set(this.expanded());
      if (!next.delete(dir)) next.add(dir);
      this.expanded.set(next);
    } else {
      const next = new Set(this.collapsed());
      if (!next.delete(dir)) next.add(dir);
      this.collapsed.set(next);
    }
  }

  protected collapseAll(): void {
    this.expanded.set(new Set());
  }

  protected open(runId: string, path: string, preview: boolean): void {
    if (this.run()?.status === 'running') this.workspace.follow.set(false);
    this.workspace.openFile(runId, path, preview);
  }
}

/** `a/b/c.ts` → `a`, `a/b`. */
function ancestors(path: string): string[] {
  const parts = path.split('/');
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** Folders before files at each level, like most editors. */
function byFolderThenName(a: string, b: string): number {
  const pa = a.split('/');
  const pb = b.split('/');
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue;
    const aDir = i < pa.length - 1;
    const bDir = i < pb.length - 1;
    if (aDir !== bDir) return aDir ? -1 : 1;
    return pa[i].localeCompare(pb[i]);
  }
  return pa.length - pb.length;
}
