import { Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AGENT_META } from '../../services/agents/agent-meta';
import { TermCommand, TerminalsService } from '../../services/app/terminals.service';
import { RunsService } from '../../services/runs/runs.service';
import { WorkspaceService } from '../../services/workspace.service';
import { UiService } from '../../services/app/ui.service';
import { Splitter } from '../../shared/ui/splitter';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { AgentId } from '../../core/protocol';
import { RUN_STATUS_LABEL } from '../../services/runs/run';
import { copyText } from '../../shared/utils/clipboard';
import { LogSection, filterSections, lineText, logSections, logText, sectionTitle } from './log-sections';
import { fmtTime } from '../../shared/utils/format';
import { IS_MAC, KEYS } from '../../shared/utils/keys';
import { t } from '../../i18n/translate';

const TAB_KEY = 'tg.bottom';
/** '1' once the user folds the drawer in the Code view; it then stays folded there. */
const CODE_FOLDED_KEY = 'tg.codeTermFolded';

/** What the agent is told by "Ask <agent> to fix" on a failed command block. */
export function commandFixMessage(c: TermCommand): string {
  const code = c.code === null ? 'bị dừng' : `mã ${c.code}`; // i18n: agent
  const output = c.output.trimEnd().split('\n').slice(-60).join('\n');
  return `Lệnh \`${c.command}\` trong terminal của tôi báo lỗi (${code}). Hãy tìm nguyên nhân và sửa, đừng sửa hay bỏ qua test chỉ để qua. Phần cuối output:\n\`\`\`\n${output}\n\`\`\``; // i18n: agent
}

/** "0.1 s", "6.4 s", "2 m 10 s". */
export function blockTime(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m} m ${Math.floor(s % 60)} s`;
}
type BottomTab = 'log' | 'shell';

function readTab(): BottomTab {
  try {
    return localStorage.getItem(TAB_KEY) === 'log' ? 'log' : 'shell';
  } catch {
    return 'shell';
  }
}

/**
 * The side panel's bottom drawer, under whichever tab is open. Folding it only hides the host:
 * the conversation's xterm element is kept by `TerminalsService` and moved back in. Its height
 * is `--h-term` (`LayoutService`, pane `term`). Log: the selected conversation's runs, sub-agents included, in one
 * chat-like log with filters (it does not change which conversation is open).
 * Terminal: the user's shell of the selected conversation, where its agent works.
 */
@Component({
  selector: 'tg-terminal',
  imports: [AgentAvatar, Splitter],
  host: { '[class.max]': 'max() && !collapsed()' },
  template: `
    <div class="term tg-terminal-scope" [class.collapsed]="collapsed()">
      @if (!collapsed()) { <tg-splitter class="split-edge" pane="term" axis="y" target="parent" [grow]="-1" /> }
      <div class="term-tabs" role="tablist" [attr.aria-label]="t('code.term.drawer')">
        <button role="tab" class="term-tab tty-mode" [class.active]="tab() === 'shell'" [attr.aria-selected]="tab() === 'shell'" [title]="'Terminal · ' + keys.terminal" (click)="show('shell')">Terminal</button>
        <button role="tab" class="term-tab tty-mode" [class.active]="tab() === 'log'" [attr.aria-selected]="tab() === 'log'" [title]="'Log · ' + keys.log" (click)="show('log')">Log@if (errorCount()) {<span class="term-badge" [attr.aria-label]="t('code.log.errorCount', { n: errorCount() })">{{ errorCount() }}</span>}</button>
        <span class="tty-sep" aria-hidden="true"></span>
        @if (tab() === 'shell') {
          @if (shellState(); as st) {
            <span class="dim mono ellipsis tty-where" [title]="st.cwd">{{ st.shell }} · {{ shortDir(st.cwd) }}</span>
          }
          <span class="spacer"></span>
          @if (shellState()?.alive) {
            <button class="icon-btn term-act" [attr.aria-label]="t('code.term.clear')" [title]="keys.clearTerm ? t('code.term.clear') + ' · ' + keys.clearTerm : t('code.term.clear')" (click)="clearShell()">
              <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>
            </button>
          }
          @if (key() && cwd()) {
            @if (shellState(); as st) {
              @if (!st.alive) {
                <button class="btn ghost sm" (click)="reopen()">{{ t('code.term.reopen') }}</button>
              } @else if (st.cwd !== cwd()) {
                <button class="btn ghost sm" (click)="reopen()" [title]="t('code.term.agentAt', { cwd: cwd() ?? '' })">{{ t('code.term.openAtAgent') }}</button>
              }
            }
          }
        } @else {
          <span class="spacer"></span>
          @for (r of runningInThread(); track r.id) {
            <button class="btn ghost sm" (click)="runs.stop(r.id)">{{ t('code.term.stop', { agent: meta[r.agent].name }) }}</button>
          }
        }
        @if (!collapsed()) {
          <button class="icon-btn term-act" [attr.aria-pressed]="max()" [attr.aria-label]="max() ? t('code.term.restore') : t('code.term.maximize')" [title]="max() ? t('code.term.restore') : t('code.term.maximize')" (click)="max.set(!max())">
            @if (max()) { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg> }
            @else { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg> }
          </button>
        }
        <button class="icon-btn sp-drawer-toggle" [attr.aria-expanded]="!collapsed()" [attr.aria-label]="collapsed() ? t('code.term.openDrawer') : t('code.term.foldDrawer')"
          [title]="collapsed() ? t('code.term.openDrawer') : t('code.term.foldDrawer')" (click)="toggle()">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </button>
      </div>
      @if (!collapsed() && tab() === 'shell') {
        @if (key()) {
          @if (lastCommand(); as c) {
            <div class="tk" [attr.data-state]="blockState(c)" role="status">
              <span class="tk-rail" aria-hidden="true"></span>
              <div class="tk-in">
                <div class="tk-head">
                  <span class="tk-pr" aria-hidden="true">❯</span>
                  <span class="tk-cmd mono ellipsis" [title]="c.command">{{ c.command }}</span>
                  <span class="tk-meta">
                    @if (c.endedAt === null) {
                      <span class="tk-spin" aria-hidden="true"></span>{{ t('code.term.running', { time: elapsed(c) }) }}
                      <button class="tk-ax" (click)="interrupt()">{{ t('code.term.stopCmd') }} {{ keys.interrupt }}</button>
                    } @else {
                      <span class="tk-axs">
                        <button class="tk-ax" (click)="copyCommand(c)">{{ copiedCmd() ? t('common.copied') : t('code.term.copy') }}</button>
                        <button class="tk-ax" (click)="rerun(c)">{{ t('code.term.rerun') }}</button>
                      </span>
                      @if (c.code === 0) { <span class="tk-ok">✓</span> }
                      @else { <span class="tk-bad">✗ {{ c.code === null ? t('code.term.stopped') : t('code.term.exit', { code: c.code }) }}</span> }
                      <span class="mono">{{ elapsed(c) }}</span>
                    }
                  </span>
                </div>
                @if (c.endedAt !== null && c.code !== 0 && c.code !== 130 && fixRun(); as r) {
                  @if (fixSent() === c.startedAt) {
                    <span class="tk-fix sent"><tg-agent-avatar [agent]="r.agent" [size]="14" />{{ t('code.term.fixSent', { agent: agentName(r.agent) }) }}</span>
                  } @else {
                    <button class="tk-fix" (click)="askFix(c)"><tg-agent-avatar [agent]="r.agent" [size]="14" />{{ t('code.term.askFix', { agent: agentName(r.agent) }) }}<span class="tk-fix-hint">· {{ t('code.term.askFixHint') }}</span></button>
                  }
                }
              </div>
            </div>
          }
          <div #shell class="tty-host" (keydown)="shellKey($event)"></div>
        } @else {
          <p class="dim term-body">{{ t('code.term.noProject') }}</p>
        }
      }
      @if (!collapsed() && tab() === 'log') {
        <div class="lg-tools">
          @if (pinned(); as p) {
            <button class="lg-chip active lg-pin" aria-pressed="true" [attr.aria-label]="t('code.log.unpin')" [title]="t('code.log.unpinTitle')" (click)="ui.logRun.set(null)">
              <tg-agent-avatar [agent]="p.agent" [size]="14" />{{ t('code.log.only', { agent: meta[p.agent].name }) }}<span aria-hidden="true">✕</span>
            </button>
          }
          @if (logAgents().length > 1) {
            <span class="lg-chips" role="group" [attr.aria-label]="t('code.log.byAgent')">
              <button class="lg-chip" [class.active]="!logAgent() && !pinned()" [attr.aria-pressed]="!logAgent() && !pinned()" (click)="logAgent.set(null); ui.logRun.set(null)">{{ t('code.log.all') }}</button>
              @for (a of logAgents(); track a) {
                <button class="lg-chip" [class.active]="logAgent() === a" [attr.aria-pressed]="logAgent() === a" (click)="logAgent.set(logAgent() === a ? null : a); ui.logRun.set(null)">
                  <tg-agent-avatar [agent]="a" [size]="14" />{{ meta[a].name }}
                </button>
              }
            </span>
          }
          <button class="lg-chip" [class.active]="errorsOnly()" [attr.aria-pressed]="errorsOnly()" (click)="errorsOnly.set(!errorsOnly())">{{ t('code.log.errorsOnly') }}</button>
          <input class="lg-search" type="search" [placeholder]="t('code.log.search')" [attr.aria-label]="t('code.log.search')" [value]="logQuery()" (input)="logQuery.set($any($event.target).value)" />
          <button class="lg-chip" [class.active]="follow()" [attr.aria-pressed]="follow()" [title]="t('code.log.followTitle')" (click)="setFollow(!follow())">{{ t('code.log.follow') }}</button>
          @if (sections().length) {
            <button class="lg-copy" [class.done]="copied()" (click)="copyLog()" [title]="copied() ? t('common.copied') : t('code.log.copyTitle')" [attr.aria-label]="copied() ? t('common.copied') : t('code.log.copy')">
              @if (copied()) { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg> }
              @else { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg> }
            </button>
          }
        </div>
        <div #body class="term-body lg-body">
          @for (s of shownSections(); track s.run.id) {
            <section class="lg-sec" [attr.data-role]="s.role" [attr.aria-label]="title(s)">
              <header class="lg-head">
                @if (s.role !== 'main') { <span class="lg-arrow" aria-hidden="true">↳</span> }
                <tg-agent-avatar [agent]="s.run.agent" [size]="18" />
                <strong>{{ title(s) }}</strong>
                @if (s.role !== 'main' && s.run.prompt) { <span class="lg-task ellipsis" [title]="s.run.prompt">{{ s.run.prompt }}</span> }
                <span class="spacer"></span>
                <span class="dim mono">{{ clock(s.run.startedAt) }}</span>
                <span class="pill" [attr.data-status]="s.run.status">{{ statusLabel[s.run.status] }}</span>
              </header>
              @for (e of s.entries; track $index) {
                @if (e.kind === 'user') {
                  <div class="lg-user">@if (e.text) {<span>{{ e.text }}</span>}@if (e.files) {<span class="dim">📎 {{ t('code.log.files', { n: e.files }) }}</span>}</div>
                } @else {
                  <div class="line lg-line mono" [attr.data-tone]="e.line.tone">{{ lineText(e.line) }}</div>
                }
              } @empty {
                <div class="dim lg-line">{{ t('code.log.noLines') }}</div>
              }
            </section>
          } @empty {
            <p class="dim">{{ sections().length ? t('code.log.noMatch') : t('code.log.empty') }}</p>
          }
        </div>
      }
    </div>
  `,
})
export class Terminal {
  protected readonly runs = inject(RunsService);
  private readonly backend = inject(AgentBackend);
  private readonly workspace = inject(WorkspaceService);
  private readonly terminals = inject(TerminalsService);
  protected readonly ui = inject(UiService);
  protected readonly t = t;
  protected readonly lineText = lineText;
  protected readonly meta = AGENT_META;
  protected readonly tab = signal<BottomTab>(readTab());
  private readonly shell = viewChild<ElementRef<HTMLElement>>('shell');
  /** The conversation whose shell shows: the selected run's, else the open project's. */
  protected readonly key = computed(() => {
    const run = this.runs.selected();
    if (run?.thread) return run.thread;
    const root = this.workspace.project()?.root;
    return root ? `project:${root}` : null;
  });
  /** Where the selected run's agent works; null while it is being asked. */
  protected readonly cwd = signal<string | null>(null);
  protected readonly shellState = computed(() => {
    const key = this.key();
    return key ? (this.terminals.state()[key] ?? null) : null;
  });
  /** The thread shows the same run; the raw log is there when asked for. */
  protected readonly collapsed = signal(true);
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');
  protected readonly statusLabel = RUN_STATUS_LABEL;
  protected readonly sections = computed(() => logSections(this.runs.runs(), this.runs.selected()?.thread));
  protected readonly logAgent = signal<AgentId | null>(null);
  protected readonly errorsOnly = signal(false);
  protected readonly logQuery = signal('');
  protected readonly logAgents = computed(() => [...new Set(this.sections().map((s) => s.run.agent))]);
  protected readonly shownSections = computed(() => filterSections(this.sections(), { agent: this.logAgent(), errorsOnly: this.errorsOnly(), query: this.logQuery(), run: this.pinned()?.id ?? null }));
  /** The run pinned from the agent window, while it is part of this conversation. */
  protected readonly pinned = computed(() => {
    const id = this.ui.logRun();
    return id ? (this.sections().find((s) => s.run.id === id)?.run ?? null) : null;
  });
  protected readonly runningInThread = computed(() => this.sections().map((s) => s.run).filter((r) => r.status === 'running'));
  protected readonly copied = signal(false);
  /** Errors in this conversation's log: the Log tab shows the count so a failure is not missed. */
  protected readonly errorCount = computed(() => this.sections().reduce((n, s) => n + s.entries.filter((e) => e.kind !== 'user' && e.line.tone === 'error').length, 0));
  /** Stay at the bottom as lines arrive; scrolling up to read turns it off. */
  protected readonly follow = signal(true);
  /** The drawer fills the side panel (board `Terminal`, Maximize). */
  protected readonly max = signal(false);
  /** The conversation's latest command block; none for a shell without the integration. */
  protected readonly lastCommand = computed(() => {
    const key = this.key();
    return key ? (this.terminals.commands()[key]?.at(-1) ?? null) : null;
  });
  /** The run "Ask <agent> to fix" sends to: the selected one, while its session takes messages. */
  protected readonly fixRun = computed(() => {
    const r = this.runs.selected();
    return r && r.status === 'idle' && !r.restored ? r : null;
  });
  protected readonly fixSent = signal<number | null>(null);
  protected readonly copiedCmd = signal(false);
  protected readonly keys = KEYS;
  /** Ticks while a command runs, for its time. */
  private readonly tick = signal(Date.now());

  protected blockState(c: TermCommand): 'running' | 'ok' | 'fail' {
    return c.endedAt === null ? 'running' : c.code === 0 ? 'ok' : 'fail';
  }

  protected elapsed(c: TermCommand): string {
    return blockTime((c.endedAt ?? this.tick()) - c.startedAt);
  }

  protected agentName(agent: AgentId): string {
    return AGENT_META[agent].name.replace(/ (Code|CLI)$/, '');
  }

  protected interrupt(): void {
    const key = this.key();
    if (key) this.terminals.interrupt(key);
  }

  protected rerun(c: TermCommand): void {
    const key = this.key();
    if (key) this.terminals.rerun(key, c.command);
  }

  protected async copyCommand(c: TermCommand): Promise<void> {
    if (!(await copyText(c.command))) return;
    this.copiedCmd.set(true);
    setTimeout(() => this.copiedCmd.set(false), 1500);
  }

  protected async askFix(c: TermCommand): Promise<void> {
    const r = this.fixRun();
    if (!r) return;
    this.fixSent.set(c.startedAt);
    try {
      await this.runs.sendMessage(r.id, commandFixMessage(c));
    } catch {
      this.fixSent.set(null);
    }
  }

  /**
   * ⌘K in the shell clears it on macOS; elsewhere Ctrl+K stays the shell's own key (kill line).
   * Either way the app's Search (⌘K everywhere else) does not open over the terminal.
   */
  protected shellKey(e: KeyboardEvent): void {
    if (e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return;
    if (IS_MAC ? e.metaKey : e.ctrlKey) e.stopPropagation();
    if (IS_MAC && e.metaKey) {
      e.preventDefault();
      this.clearShell();
    }
  }

  /** ⌘T opens the terminal, ⌘⇧L the log (board `Terminal`); ⌘J is the panel itself (`ThreadList`). */
  @HostListener('window:keydown', ['$event'])
  protected onKey(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || this.ui.screen() !== 'chat' || this.ui.agentWindow()) return;
    // Typed in the shell: Ctrl+T and friends belong to it.
    if (e.target instanceof Element && e.target.closest('.tty-host')) return;
    const key = e.key.toLowerCase();
    if (key === 't' && !e.shiftKey) {
      e.preventDefault();
      this.ui.sideOpen.set(true);
      this.show('shell');
      queueMicrotask(() => { const k = this.key(); if (k) this.terminals.focus(k); });
    } else if (key === 'l' && e.shiftKey) {
      e.preventDefault();
      this.ui.sideOpen.set(true);
      this.show('log');
    }
  }

  protected setFollow(on: boolean): void {
    this.follow.set(on);
    const el = this.body()?.nativeElement;
    if (on && el) el.scrollTop = el.scrollHeight;
  }

  protected clearShell(): void {
    const key = this.key();
    if (key) this.terminals.clear(key);
  }

  protected title(s: LogSection): string { return sectionTitle(s); }
  protected clock(ms: number): string { return fmtTime(ms); }

  protected async copyLog(): Promise<void> {
    if (!(await copyText(logText(this.shownSections())))) return;
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1500);
  }

  protected toggle(): void {
    const folded = !this.collapsed();
    this.collapsed.set(folded);
    if (!this.ui.codeMode()) return;
    try {
      localStorage.setItem(CODE_FOLDED_KEY, folded ? '1' : '0');
    } catch { /* storage off: the choice lasts this session */ }
  }

  protected show(tab: BottomTab): void {
    this.tab.set(tab);
    this.collapsed.set(false);
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch { /* storage off: the choice lasts this session */ }
  }

  protected shortDir(path: string): string {
    const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
    return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path;
  }

  protected reopen(): void {
    const key = this.key();
    const cwd = this.cwd();
    const el = this.shell()?.nativeElement;
    if (key && cwd && el) void this.terminals.reopen(key, cwd, el);
  }

  constructor() {
    // The Code view opens with the terminal showing (board `Code`) unless the user folded it there;
    // back in the chat the drawer folds again so the thread keeps the height.
    effect(() => {
      const code = this.ui.codeMode();
      untracked(() => {
        let folded = false;
        try { folded = localStorage.getItem(CODE_FOLDED_KEY) === '1'; } catch { /* default: open */ }
        this.collapsed.set(code ? folded : true);
      });
    });
    // Ask where the selected run works; without a run (or a worktree), the project folder.
    let asked = 0;
    effect(() => {
      const run = this.runs.selected();
      const root = run?.project || this.workspace.project()?.root || null;
      const ticket = ++asked;
      untracked(() => {
        this.cwd.set(null);
        if (!run) return this.cwd.set(root);
        this.backend.runDir(run.id)
          .then((dir) => ticket === asked && this.cwd.set(dir))
          .catch(() => ticket === asked && this.cwd.set(root));
      });
    });
    // Show the conversation's shell when the terminal tab is open.
    effect(() => {
      const el = this.shell()?.nativeElement;
      const key = this.key();
      const cwd = this.cwd();
      if (!el || !key || !cwd) return;
      untracked(() => void this.terminals.attach(key, cwd, el));
    });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      const key = this.key();
      if (key) this.terminals.resize(key);
    });
    effect(() => {
      const el = this.shell()?.nativeElement;
      observer?.disconnect();
      if (el) observer?.observe(el);
    });
    let ticking: ReturnType<typeof setInterval> | null = null;
    effect(() => {
      const running = this.lastCommand()?.endedAt === null;
      untracked(() => {
        if (running && !ticking) ticking = setInterval(() => this.tick.set(Date.now()), 1000);
        if (!running && ticking) { clearInterval(ticking); ticking = null; }
        this.tick.set(Date.now());
      });
    });
    inject(DestroyRef).onDestroy(() => { observer?.disconnect(); if (ticking) clearInterval(ticking); });
    // Another conversation: its filters start over, but a run just pinned there stays.
    effect(() => {
      const thread = this.runs.selected()?.thread;
      untracked(() => {
        this.logAgent.set(null); this.errorsOnly.set(false); this.logQuery.set('');
        const pin = this.ui.logRun();
        if (pin && this.runs.runs().find((r) => r.id === pin)?.thread !== thread) this.ui.logRun.set(null);
      });
    });
    // Pinned from the agent window: open the Log on it.
    effect(() => {
      this.ui.logPins();
      if (this.ui.logRun()) untracked(() => this.show('log'));
    });
    effect(() => {
      this.shownSections().reduce((n, s) => n + s.entries.length, 0);
      const el = this.body()?.nativeElement;
      if (!el) return;
      if (!el.onscroll) el.onscroll = () => this.follow.set(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
      if (untracked(this.follow)) queueMicrotask(() => (el.scrollTop = el.scrollHeight));
    });
  }
}
