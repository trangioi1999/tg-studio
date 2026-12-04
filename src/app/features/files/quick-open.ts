import { Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { fuzzyFiles } from '../../shared/utils/fuzzy';
import { KEYS } from '../../shared/utils/keys';
import { QuickOpenService } from '../../services/app/quick-open.service';
import { UiService } from '../../services/app/ui.service';
import { Thread, ThreadsService } from '../../services/runs/threads.service';
import { WorkspaceService } from '../../services/workspace.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { I18nKey, t } from '../../i18n/translate';
import { fmtDate, fmtTime } from '../../shared/utils/format';

type Result = { kind: 'thread'; key: string; thread: Thread } | { kind: 'file'; key: string; path: string };

type Filter = 'all' | 'chats' | 'files';

const FILTER_LABEL: Record<Filter, I18nKey> = { all: 'code.qo.all', chats: 'code.qo.chats', files: 'code.qo.files' };

const STATUS_LABEL: Record<Thread['status'], I18nKey> = {
  running: 'conversation.statusRunning',
  needs_you: 'conversation.statusNeedsYou',
  failed: 'conversation.statusFailed',
  waiting: 'conversation.statusDone',
  ended: 'conversation.statusStopped',
};

/** The type badge of board `QuickOpen`: two letters, coloured by kind. */
const BADGE: Record<string, string> = { ts: 'TS', tsx: 'TS', js: 'JS', mjs: 'JS', rs: 'RS', md: 'MD', html: 'HT', scss: 'SC', css: 'CS', json: 'JS', toml: 'TO', py: 'PY', go: 'GO' };

/** Conversations listed in Tìm kiếm: enough to pick from without pushing files off screen. */
const MAX_THREADS = 8;

/** ⌘P / Ctrl+P: find a file of the open project. ⌘K / Ctrl+K: find a conversation or a file. */
@Component({
  selector: 'tg-quick-open',
  imports: [AgentAvatar],
  template: `
    @if (mode(); as m) {
      <div class="qo-backdrop" (pointerdown)="close()"></div>
      <div class="qo" role="dialog" [attr.aria-label]="m === 'all' ? t('code.qo.search') : t('code.files.quickOpen')">
        <div class="qo-head">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input #input class="qo-input" [value]="query()" (input)="query.set(input.value); index.set(0)" (keydown)="key($event)"
            [placeholder]="m === 'all' ? t('code.qo.searchPh') : t('code.qo.filePh')"
            [attr.aria-label]="m === 'all' ? t('code.qo.query') : t('code.qo.fileName')" aria-controls="qo-list" spellcheck="false" autocomplete="off" />
          @if (m === 'all') {
            <span class="qo-seg" role="group" [attr.aria-label]="t('code.qo.filter')">
              @for (f of filters; track f) {
                <button [class.on]="filter() === f" [attr.aria-pressed]="filter() === f" (click)="filter.set(f); index.set(0); input.focus()">{{ t(filterLabel[f]) }}</button>
              }
            </span>
          } @else {
            <span class="kbd">esc</span>
          }
        </div>
        <div id="qo-list" class="qo-list" role="listbox" [attr.aria-label]="m === 'all' ? t('code.qo.results') : t('code.qo.matches')">
          @for (r of results(); track r.key; let i = $index) {
            @if (m === 'all' && (i === 0 || results()[i - 1].kind !== r.kind)) {
              <span class="st-lbl qo-group" role="presentation">{{ r.kind === 'thread' ? t('code.qo.chats') : t('code.qo.files') }}</span>
            }
            @if (r.kind === 'thread') {
              <button class="qo-row qo-thread" role="option" [class.active]="i === index()" [attr.aria-selected]="i === index()"
                (pointermove)="index.set(i)" (click)="choose(r)">
                <tg-agent-avatar [agent]="r.thread.agents[0]" [size]="18" />
                <span class="qo-two">
                  <span class="qo-name ellipsis">{{ r.thread.title }}</span>
                  <span class="qo-sub ellipsis">{{ projectName(r.thread) }} · {{ when(r.thread.updatedAt) }}</span>
                </span>
                <span class="qo-dot" [attr.data-status]="r.thread.status" role="img" [attr.aria-label]="statusLabel(r.thread)"></span>
              </button>
            } @else {
              @let parts = highlight(nameOf(r.path));
              <button class="qo-row" role="option" [class.active]="i === index()" [attr.aria-selected]="i === index()"
                (pointermove)="index.set(i)" (click)="choose(r)">
                <span class="qo-ext mono" [attr.data-ext]="extOf(r.path)">{{ badgeOf(r.path) }}</span>
                <span class="qo-name">{{ parts[0] }}<b>{{ parts[1] }}</b>{{ parts[2] }}</span>
                <span class="qo-dir mono ellipsis">{{ dirOf(r.path) }}</span>
              </button>
            }
          } @empty {
            <p class="dim pad">{{ emptyText() }}</p>
          }
        </div>
        <div class="qo-foot">
          <span><span class="kbd">↑↓</span> {{ t('code.qo.move') }}</span>
          <span><span class="kbd">⏎</span> {{ t('code.qo.openKey') }}</span>
          @if (m === 'all') { <span><span class="kbd">esc</span> {{ t('code.qo.closeKey') }}</span> }
          <span class="spacer"></span>
          @if (workspace.folder() && m === 'files') {
            <span>{{ t('code.qo.count', { name: folderName(), n: workspace.projectFiles().length }) }}</span>
          } @else {
            <span class="mono">{{ m === 'all' ? keys.search : keys.quickOpen }}</span>
          }
        </div>
      </div>
    }
  `,
})
export class QuickOpen {
  protected readonly workspace = inject(WorkspaceService);
  private readonly ui = inject(UiService);
  private readonly threads = inject(ThreadsService);
  private readonly state = inject(QuickOpenService);
  protected readonly t = t;
  protected readonly keys = KEYS;
  protected readonly mode = this.state.mode;
  protected readonly query = signal('');
  protected readonly index = signal(0);
  /** Search (board `Search`): every result, conversations only, or files only. */
  protected readonly filter = signal<Filter>('all');
  protected readonly filters: Filter[] = ['all', 'chats', 'files'];
  protected readonly filterLabel = FILTER_LABEL;
  private readonly input = viewChild<ElementRef<HTMLInputElement>>('input');

  /** Conversations whose title holds the query, newest first; files after them in `all`. */
  protected readonly results = computed((): Result[] => {
    const mode = this.mode();
    if (!mode) return [];
    const files = fuzzyFiles(this.workspace.projectFiles(), this.query(), 60).map((path): Result => ({ kind: 'file', key: 'f:' + path, path }));
    if (mode === 'files' || this.filter() === 'files') return files;
    const q = this.query().trim().toLowerCase();
    const threads = this.threads.threads()
      .filter((t) => !q || t.title.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_THREADS)
      .map((thread): Result => ({ kind: 'thread', key: 't:' + thread.id, thread }));
    return this.filter() === 'chats' ? threads : [...threads, ...files];
  });

  protected readonly emptyText = computed(() => {
    if (this.mode() === 'all') return t('code.qo.noneAll');
    return this.workspace.folder() ? t('code.files.noMatch') : t('code.qo.noFolder');
  });

  constructor() {
    // Every opening, or a switch of mode, starts empty: from a shortcut or from the sidebar.
    effect(() => {
      if (!this.mode()) return;
      untracked(() => this.reset());
    });
  }

  @HostListener('window:keydown', ['$event'])
  protected onKey(e: KeyboardEvent): void {
    // The agent window is modal: nothing opens behind it.
    if (this.ui.agentWindow()) return;
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key !== 'p' && key !== 'k') return;
    e.preventDefault();
    this.state.toggle(key === 'p' ? 'files' : 'all');
  }

  private reset(): void {
    this.query.set('');
    this.index.set(0);
    this.filter.set('all');
    queueMicrotask(() => setTimeout(() => this.input()?.nativeElement.focus()));
  }

  protected close(): void {
    this.state.close();
  }

  protected key(e: KeyboardEvent): void {
    const n = this.results().length;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    } else if (e.key === 'ArrowDown' && n) {
      e.preventDefault();
      this.index.set((this.index() + 1) % n);
      this.scrollActive();
    } else if (e.key === 'ArrowUp' && n) {
      e.preventDefault();
      this.index.set((this.index() - 1 + n) % n);
      this.scrollActive();
    } else if (e.key === 'Enter' && n) {
      e.preventDefault();
      this.choose(this.results()[Math.min(this.index(), n - 1)]);
    }
  }

  private scrollActive(): void {
    queueMicrotask(() => document.querySelector('.qo-row.active')?.scrollIntoView({ block: 'nearest' }));
  }

  protected choose(r: Result): void {
    this.close();
    if (r.kind === 'thread') {
      this.ui.openRun(r.thread.latest.id);
      // Its project becomes the open one, as when picked in the sidebar.
      void this.threads.select(r.thread);
      return;
    }
    this.ui.screen.set('chat');
    this.ui.sideOpen.set(true);
    this.workspace.openSource(r.path);
  }

  protected projectName(t: Thread): string {
    return t.project.split(/[\\/]/).filter(Boolean).pop() ?? '';
  }

  protected statusLabel(th: Thread): string {
    return t(STATUS_LABEL[th.status]);
  }

  /** "14:02" today, "28 thg 11" before. */
  protected when(at: number): string {
    const d = new Date(at);
    return d.toDateString() === new Date().toDateString() ? fmtTime(at) : fmtDate(at, { day: 'numeric', month: 'short' });
  }

  protected folderName(): string {
    return this.workspace.folder()?.split(/[\\/]/).filter(Boolean).pop() ?? '';
  }

  protected extOf(path: string): string {
    const name = this.nameOf(path);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  }

  protected badgeOf(path: string): string {
    const ext = this.extOf(path);
    return BADGE[ext] ?? (ext.slice(0, 2).toUpperCase() || '·');
  }

  /** The name split around the typed text, so it shows in bold (board `QuickOpen`). */
  protected highlight(name: string): [string, string, string] {
    const q = this.query().trim().toLowerCase();
    const at = q ? name.toLowerCase().indexOf(q) : -1;
    return at < 0 ? [name, '', ''] : [name.slice(0, at), name.slice(at, at + q.length), name.slice(at + q.length)];
  }

  protected nameOf(path: string): string {
    return path.split('/').pop() ?? path;
  }

  protected dirOf(path: string): string {
    return path.split('/').slice(0, -1).join('/');
  }
}
