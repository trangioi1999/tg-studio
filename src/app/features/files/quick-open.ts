import { Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { fuzzyFiles } from '../../shared/utils/fuzzy';
import { KEYS } from '../../shared/utils/keys';
import { QuickOpenService } from '../../services/app/quick-open.service';
import { UiService } from '../../services/app/ui.service';
import { Thread, ThreadsService } from '../../services/runs/threads.service';
import { WorkspaceService } from '../../services/workspace.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { FileIcon } from '../../shared/ui/file-icon';
import { t } from '../../i18n/translate';

type Result = { kind: 'thread'; key: string; thread: Thread } | { kind: 'file'; key: string; path: string };

/** Conversations listed in Tìm kiếm: enough to pick from without pushing files off screen. */
const MAX_THREADS = 8;

/** ⌘P / Ctrl+P: find a file of the open project. ⌘K / Ctrl+K: find a conversation or a file. */
@Component({
  selector: 'tg-quick-open',
  imports: [AgentAvatar, FileIcon],
  template: `
    @if (mode(); as m) {
      <div class="qo-backdrop" (pointerdown)="close()"></div>
      <div class="qo" role="dialog" [attr.aria-label]="m === 'all' ? t('code.qo.search') : t('code.files.quickOpen')">
        <input #input class="qo-input" [value]="query()" (input)="query.set(input.value); index.set(0)" (keydown)="key($event)"
          [placeholder]="m === 'all' ? t('code.qo.searchPh') : t('code.qo.filePh')"
          [attr.aria-label]="m === 'all' ? t('code.qo.query') : t('code.qo.fileName')" aria-controls="qo-list" spellcheck="false" autocomplete="off" />
        <div id="qo-list" class="qo-list" role="listbox" [attr.aria-label]="m === 'all' ? t('code.qo.results') : t('code.qo.matches')">
          @for (r of results(); track r.key; let i = $index) {
            @if (r.kind === 'thread') {
              <button class="qo-row qo-thread" role="option" [class.active]="i === index()" [attr.aria-selected]="i === index()"
                (pointermove)="index.set(i)" (click)="choose(r)">
                <tg-agent-avatar [agent]="r.thread.agents[0]" [size]="16" />
                <span class="qo-name ellipsis">{{ r.thread.title }}</span>
                <span class="qo-dir dim ellipsis">{{ projectName(r.thread) }}</span>
              </button>
            } @else {
              <button class="qo-row" role="option" [class.active]="i === index()" [attr.aria-selected]="i === index()"
                (pointermove)="index.set(i)" (click)="choose(r)">
                <tg-file-icon [name]="r.path" />
                <span class="qo-name">{{ nameOf(r.path) }}</span>
                <span class="qo-dir dim ellipsis">{{ dirOf(r.path) }}</span>
              </button>
            }
          } @empty {
            <p class="dim pad">{{ emptyText() }}</p>
          }
        </div>
        <div class="qo-foot dim"><span>{{ t('code.qo.pick') }}</span><span>{{ t('code.qo.open') }}</span><span>{{ t('code.qo.close') }}</span><span class="spacer"></span><span>{{ m === 'all' ? keys.search : keys.quickOpen }}</span></div>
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
  private readonly input = viewChild<ElementRef<HTMLInputElement>>('input');

  /** Conversations whose title holds the query, newest first; files after them in `all`. */
  protected readonly results = computed((): Result[] => {
    const mode = this.mode();
    if (!mode) return [];
    const files = fuzzyFiles(this.workspace.projectFiles(), this.query(), 60).map((path): Result => ({ kind: 'file', key: 'f:' + path, path }));
    if (mode === 'files') return files;
    const q = this.query().trim().toLowerCase();
    const threads = this.threads.threads()
      .filter((t) => !q || t.title.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_THREADS)
      .map((thread): Result => ({ kind: 'thread', key: 't:' + thread.id, thread }));
    return [...threads, ...files];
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

  protected nameOf(path: string): string {
    return path.split('/').pop() ?? path;
  }

  protected dirOf(path: string): string {
    return path.split('/').slice(0, -1).join('/');
  }
}
