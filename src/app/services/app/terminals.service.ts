import { ThemeService } from './theme.service';
import { Injectable, InjectionToken, effect, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { errorText } from '../../shared/utils/errors';
import { t } from '../../i18n/translate';
import { loadXterm } from '../../features/workbench/xterm';

/** What the service needs of xterm.js, so tests can stand in for it. */
export interface XtermLike {
  readonly cols: number;
  readonly rows: number;
  open(el: HTMLElement): void;
  write(data: string): void;
  onData(cb: (data: string) => void): void;
  /** Fits the terminal to its element. */
  fit(): void;
  focus(): void;
  refreshTheme(): void;
  /** Drops the scrollback and the screen, keeping the prompt line. */
  clear(): void;
  dispose(): void;
}

export const XTERM = new InjectionToken<() => Promise<XtermLike>>('xterm', { providedIn: 'root', factory: () => loadXterm });

export interface TerminalState {
  alive: boolean;
  shell: string;
  cwd: string;
}

/** A command the user ran in a shell with the integration (board `Terminal`, blocks). */
export interface TermCommand {
  command: string;
  startedAt: number;
  endedAt: number | null;
  code: number | null;
  /** The end of its output, plain text (for "Ask <agent> to fix"). */
  output: string;
}

/** Blocks kept per conversation. */
const MAX_COMMANDS = 20;

interface Session {
  key: string;
  term: XtermLike;
  /** Moved between containers, so a conversation keeps its screen when the user switches. */
  host: HTMLDivElement;
  id: string | null;
}

/** One user shell per conversation, kept while the app runs. */
@Injectable({ providedIn: 'root' })
export class TerminalsService {
  private readonly backend = inject(AgentBackend);
  private readonly load = inject(XTERM);
  private readonly sessions = new Map<string, Session>();
  /** Output that arrived before `terminalOpen` returned the shell's id. */
  private readonly early = new Map<string, string>();
  private listening: Promise<void> | null = null;
  /** Per conversation: absent until its shell is first opened. */
  readonly state = signal<Record<string, TerminalState>>({});
  /** Per conversation, oldest first: empty for a shell without the integration. */
  readonly commands = signal<Record<string, TermCommand[]>>({});

  constructor() {
    const theme = inject(ThemeService);
    effect(() => {
      theme.resolved(); theme.accent();
      for (const session of this.sessions.values()) session.term.refreshTheme();
    });
  }

  /** Shows the conversation's terminal in `el`, opening its shell in `cwd` the first time. */
  async attach(key: string, cwd: string, el: HTMLElement): Promise<void> {
    await this.listen();
    let s = this.sessions.get(key);
    if (!s) {
      let term: XtermLike;
      try {
        term = await this.load();
      } catch (e) {
        const p = document.createElement('p');
        p.className = 'error-text tty-error';
        p.textContent = t('shell.terminalLoadFailed', { error: errorText(e) });
        el.replaceChildren(p);
        return;
      }
      const host = document.createElement('div');
      host.className = 'tty-term';
      const session: Session = { key, term, host, id: null };
      term.onData((data) => {
        if (session.id) this.backend.terminalWrite(session.id, data).catch(() => undefined);
      });
      this.sessions.set(key, session);
      el.replaceChildren(host);
      term.open(host);
      term.refreshTheme();
      s = session;
    } else if (s.host.parentElement !== el) {
      el.replaceChildren(s.host);
    }
    s.term.fit();
    if (!(key in this.state())) await this.start(s, cwd);
    s.term.focus();
  }

  /** A new shell for the conversation in `cwd`, closing the old one if it still runs. */
  async reopen(key: string, cwd: string, el: HTMLElement): Promise<void> {
    const s = this.sessions.get(key);
    if (!s) return this.attach(key, cwd, el);
    if (s.id) {
      const id = s.id;
      s.id = null;
      await this.backend.terminalClose(id).catch(() => undefined);
    }
    s.term.write('\r\n');
    this.commands.update(({ [key]: _, ...rest }) => rest);
    await this.start(s, cwd);
    s.term.focus();
  }

  clear(key: string): void {
    this.sessions.get(key)?.term.clear();
    this.commands.update(({ [key]: _, ...rest }) => rest);
  }

  /** ⌃C to the shell: stops the command in front. */
  interrupt(key: string): void {
    this.type(key, '\x03');
  }

  /** Runs `command` again, as if typed. */
  rerun(key: string, command: string): void {
    this.type(key, `${command}\r`);
  }

  focus(key: string): void {
    this.sessions.get(key)?.term.focus();
  }

  private type(key: string, data: string): void {
    const s = this.sessions.get(key);
    if (s?.id) this.backend.terminalWrite(s.id, data).catch(() => undefined);
    s?.term.focus();
  }

  /** Refits after the panel changed size and tells the shell. */
  resize(key: string): void {
    const s = this.sessions.get(key);
    if (!s) return;
    s.term.fit();
    if (s.id) this.backend.terminalResize(s.id, s.term.cols, s.term.rows).catch(() => undefined);
  }

  /** Ends and forgets the conversation's shell (the conversation was deleted). */
  async close(key: string): Promise<void> {
    const s = this.sessions.get(key);
    if (!s) return;
    this.sessions.delete(key);
    if (s.id) await this.backend.terminalClose(s.id).catch(() => undefined);
    s.term.dispose();
    s.host.remove();
    this.state.update(({ [key]: _, ...rest }) => rest);
    this.commands.update(({ [key]: _, ...rest }) => rest);
  }

  private async start(s: Session, cwd: string): Promise<void> {
    try {
      const info = await this.backend.terminalOpen(s.key, cwd, Math.max(s.term.cols, 2), Math.max(s.term.rows, 2));
      s.id = info.id;
      const early = this.early.get(info.id);
      if (early) {
        this.early.delete(info.id);
        s.term.write(early);
      }
      this.state.update((st) => ({ ...st, [s.key]: { alive: true, shell: info.shell, cwd: info.cwd } }));
    } catch (e) {
      s.term.write(`\x1b[31m${t('shell.terminalOpenFailed', { error: errorText(e) })}\x1b[0m\r\n`);
      this.state.update((st) => ({ ...st, [s.key]: { alive: false, shell: '', cwd } }));
    }
  }

  private endLast(key: string, end: Pick<TermCommand, 'code' | 'output'>): void {
    const list = this.commands()[key];
    const last = list?.at(-1);
    if (!last || last.endedAt !== null) return;
    this.commands.update((all) => ({ ...all, [key]: [...list.slice(0, -1), { ...last, ...end, endedAt: Date.now() }] }));
  }

  private byId(id: string): Session | undefined {
    for (const s of this.sessions.values()) if (s.id === id) return s;
    return undefined;
  }

  private listen(): Promise<void> {
    this.listening ??= (async () => {
      await this.backend.onTerminalOutput((id, data) => {
        const s = this.byId(id);
        if (s) s.term.write(data);
        else this.early.set(id, (this.early.get(id) ?? '') + data);
      });
      await this.backend.onTerminalExit((id) => {
        const s = this.byId(id);
        if (!s) return;
        s.id = null;
        s.term.write(`\r\n\x1b[2m[${t('shell.terminalExited')}]\x1b[0m\r\n`);
        this.state.update((st) => ({ ...st, [s.key]: { ...st[s.key], alive: false } }));
        // A command cut off by the shell's end is not left running.
        this.endLast(s.key, { code: null, output: '' });
      });
      await this.backend.onTerminalCommand((e) => {
        const s = this.byId(e.id);
        if (!s) return;
        if (e.kind === 'start') {
          const block: TermCommand = { command: e.command ?? '', startedAt: Date.now(), endedAt: null, code: null, output: '' };
          this.commands.update((all) => ({ ...all, [s.key]: [...(all[s.key] ?? []), block].slice(-MAX_COMMANDS) }));
        } else {
          this.endLast(s.key, { code: e.code, output: e.output ?? '' });
        }
      });
    })();
    return this.listening;
  }
}
