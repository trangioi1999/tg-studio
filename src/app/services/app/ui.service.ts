import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { RunsService } from '../runs/runs.service';
import { WorkspaceService } from '../workspace.service';

export type Screen = 'chat' | 'mission' | 'settings' | 'usage' | 'project' | 'onboarding';
export type ConsoleView = 'log' | 'changes' | 'editor' | 'compare';
/** The side panel's tabs: the conversation's agents, its changes, the files and editors. */
export type PanelTab = 'progress' | 'changes' | 'files';
/** The three views of the top bar (board TopBar): the conversation, the project's code, everything running. */
export type View = 'chat' | 'code' | 'agents';
/** The parts of Cài đặt: language, theme, the open project's hooks, agents, MCP and skills, usage with prices and budgets, version and diagnostics. */
export type SettingsTab = 'agents' | 'accounts' | 'proxies' | 'connections' | 'network' | 'budget' | 'general' | 'diagnostics' | 'about';
/** Tab order of Cài đặt (board `Settings`): agent-facing first, app preferences after. */
export const SETTINGS_ORDER: SettingsTab[] = ['agents', 'accounts', 'proxies', 'connections', 'network', 'budget', 'general', 'diagnostics', 'about'];

/** Below this width the sidebar folds to a rail on its own (spec §6). */
export const NARROW_QUERY = '(max-width: 1199px)';
export const SIDEBAR_KEY = 'tg.sidebar';
/** Below this the code panel is too narrow for the file tree and an editor side by side. */
export const SIDE_COMPACT_PX = 640;

/** Which screen shows, the sidebar and the code panel, so any screen can open a run. */
@Injectable({ providedIn: 'root' })
export class UiService {
  private readonly runs = inject(RunsService);
  private readonly workspace = inject(WorkspaceService);
  readonly screen = signal<Screen>('chat');
  readonly settingsTab = signal<SettingsTab>('agents');
  /** Files and changes beside the chat. Closed until wanted. */
  readonly sideOpen = signal(false);
  /**
   * The side panel's tab. Only the user or an open they asked for changes it (a file → Tệp,
   * a review → Thay đổi); new events never do.
   */
  readonly panelTab = signal<PanelTab>('progress');
  /** The parallel group compared in the Thay đổi tab, instead of the selected run's changes. */
  readonly compareGroup = signal<string | null>(null);
  /** The panel is narrower than {@link SIDE_COMPACT_PX}: the file tree folds away unless asked for. */
  readonly sideCompact = signal(false);
  /** The user's choice for the file tree beside the editor; null follows the panel's width. */
  readonly filesOpen = signal<boolean | null>(null);
  readonly filesShown = computed(() => this.filesOpen() ?? !this.sideCompact());
  /** The run whose big terminal window is open, if any. */
  readonly agentWindow = signal<string | null>(null);
  /** The Running sessions drawer (board Sessions), opened from the sidebar's Tegi row. */
  readonly sessionsOpen = signal(false);
  /** Per parent run, the delegated agent open as a small terminal: one per message, even across markers. */
  readonly openDelegation = signal<Record<string, string>>({});
  private agentWindowFrom: HTMLElement | null = null;
  /** The run it opened on, so focus can go back to that child's row when the opener folded away. */
  private agentWindowRun: string | null = null;
  /** The one run the bottom Log shows, pinned there from the agent window; null shows them all. */
  readonly logRun = signal<string | null>(null);
  /** Bumped on every pin, so pinning the same run again still opens the Log. */
  readonly logPins = signal(0);
  /** Bumped on every open, so a window closed and reopened on the same run starts over. */
  readonly agentWindowOpens = signal(0);
  /** The window is narrower than {@link NARROW_QUERY}. */
  readonly narrow = signal(false);
  /** The user's choice on a wide window, kept per machine. */
  readonly sidebarPref = signal(readSidebar());
  /** On a narrow window the sidebar opens over the chat until a choice is made or ⌘B again. */
  readonly sidebarPeek = signal(false);
  /** The sidebar shows as a rail of icons. */
  readonly sidebarCollapsed = computed(() => (this.narrow() ? !this.sidebarPeek() : !this.sidebarPref()));

  constructor() {
    this.workspace.onOpen((tab) => {
      if (tab.kind === 'changes' || tab.kind === 'compare') {
        this.compareGroup.set(tab.kind === 'compare' ? tab.group : null);
        this.panelTab.set('changes');
        // A review lives beside the chat (board `Review`), not in the Code view.
        this.codeMode.set(false);
      } else {
        this.panelTab.set('files');
      }
      this.sideOpen.set(true);
    });
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(NARROW_QUERY);
    this.narrow.set(mq.matches);
    const onChange = (e: MediaQueryListEvent) => {
      this.narrow.set(e.matches);
      this.sidebarPeek.set(false);
    };
    mq.addEventListener?.('change', onChange);
    inject(DestroyRef).onDestroy(() => mq.removeEventListener?.('change', onChange));
  }

  /** ⌘B / Ctrl+B and the title bar button. */
  toggleSidebar(): void {
    if (this.narrow()) {
      this.sidebarPeek.set(!this.sidebarPeek());
      return;
    }
    const open = !this.sidebarPref();
    this.sidebarPref.set(open);
    writeSidebar(open);
  }

  /** A choice made in the sidebar drawer closes it. */
  closePeek(): void {
    this.sidebarPeek.set(false);
  }

  /**
   * The Code view (board `Code`): the chat screen with the side panel's files, editor and
   * terminal taking the whole width. The chat stays mounted (hidden) so its composer keeps.
   */
  readonly codeMode = signal(false);

  /** Which of the three views the top bar shows as current. */
  readonly view = computed<View | null>(() => {
    const screen = this.screen();
    if (screen === 'mission') return 'agents';
    if (screen !== 'chat') return null;
    return this.codeMode() ? 'code' : 'chat';
  });

  setView(view: View): void {
    if (view === 'agents') { this.screen.set('mission'); return; }
    this.screen.set('chat');
    this.codeMode.set(view === 'code');
    if (view === 'code') this.panelTab.set('files');
  }

  /** "← Chat" and links that leave the Code view for the conversation, panel as it was. */
  showChat(): void {
    this.screen.set('chat');
    this.codeMode.set(false);
  }

  // Back / Forward of the top bar: where the user was (screen, view, conversation).
  private readonly place = computed<Place>(() => ({ screen: this.screen(), code: this.codeMode(), run: this.runs.selectedId() }));
  private past: Place[] = [];
  private future: Place[] = [];
  private here: Place | null = null;
  private moving = false;
  readonly canBack = signal(false);
  readonly canForward = signal(false);
  private readonly track = effect(() => {
    const p = this.place();
    untracked(() => {
      if (this.here && !samePlace(this.here, p) && !this.moving) {
        this.past = [...this.past, this.here].slice(-HISTORY_MAX);
        this.future = [];
      }
      this.moving = false;
      this.here = p;
      this.canBack.set(this.past.length > 0);
      this.canForward.set(this.future.length > 0);
    });
  });

  back(): void {
    const to = this.past.at(-1);
    if (!to || !this.here) return;
    this.past = this.past.slice(0, -1);
    this.future = [...this.future, this.here];
    this.go(to);
  }

  forward(): void {
    const to = this.future.at(-1);
    if (!to || !this.here) return;
    this.future = this.future.slice(0, -1);
    this.past = [...this.past, this.here];
    this.go(to);
  }

  private go(p: Place): void {
    // A conversation deleted since is gone from the list: land on the new chat instead.
    const to = { ...p, run: p.run && this.runs.runs().some((r) => r.id === p.run) ? p.run : null };
    // Nothing changes, so the effect will not run to clear the flag.
    this.moving = !samePlace(to, this.here!);
    this.runs.selectedId.set(to.run);
    this.codeMode.set(to.code);
    this.screen.set(to.screen);
    this.canBack.set(this.past.length > 0);
    this.canForward.set(this.future.length > 0);
  }

  openSettings(tab: SettingsTab = 'agents'): void {
    this.settingsTab.set(tab);
    this.screen.set('settings');
  }

  /** The folder whose settings page (board `ProjectSettings`) is open. */
  readonly projectRoot = signal<string | null>(null);

  openProject(root: string): void {
    this.projectRoot.set(root);
    this.screen.set('project');
  }

  /** Opens the big window of a delegated agent; `from` gets the focus back when it closes. */
  openAgentWindow(runId: string, from?: HTMLElement): void {
    this.agentWindowFrom = from ?? null;
    this.agentWindowRun = runId;
    this.agentWindow.set(runId);
    this.agentWindowOpens.update((n) => n + 1);
  }

  closeAgentWindow(): void {
    this.agentWindow.set(null);
    const from = this.agentWindowFrom;
    this.agentWindowFrom = null;
    // The row that opened it may be gone (the child folded): fall back to the chat box.
    const runId = this.agentWindowRun;
    this.agentWindowRun = null;
    const row = runId && typeof document !== 'undefined' ? document.querySelector<HTMLElement>(`.dlg-toggle[data-run="${CSS.escape(runId)}"]`) : null;
    const target = from?.isConnected ? from : row ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('textarea#prompt'));
    target?.focus?.();
  }

  /** "Ghim xuống khung dưới": the bottom Log of the run's conversation, filtered to that run. */
  pinLog(runId: string): void {
    const run = this.runs.runs().find((r) => r.id === runId);
    if (!run) return;
    // The Log follows the selected conversation; a child is not a row of the chat, so pick its parent.
    if (this.runs.selected()?.thread !== run.thread) this.runs.selectedId.set(run.parent ?? run.id);
    this.screen.set('chat');
    this.sideOpen.set(true);
    this.logRun.set(runId);
    this.logPins.update((n) => n + 1);
    this.closeAgentWindow();
  }

  openRun(runId: string, view: ConsoleView = 'log'): void {
    this.runs.selectedId.set(runId);
    this.screen.set('chat');
    const run = this.runs.runs().find((r) => r.id === runId);
    // Both open the panel on its Thay đổi tab (see the constructor).
    if (view === 'compare' && run?.group) this.workspace.open({ kind: 'compare', group: run.group });
    else if (view === 'changes' && run?.task) this.workspace.open({ kind: 'changes', runId });
  }
}

interface Place {
  screen: Screen;
  code: boolean;
  run: string | null;
}

const HISTORY_MAX = 50;

function samePlace(a: Place, b: Place): boolean {
  return a.screen === b.screen && a.code === b.code && a.run === b.run;
}

function readSidebar(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== 'closed';
  } catch {
    return true;
  }
}

function writeSidebar(open: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_KEY, open ? 'open' : 'closed');
  } catch {
    /* a convenience */
  }
}
