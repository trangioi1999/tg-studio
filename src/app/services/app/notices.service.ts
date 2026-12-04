import { Injectable, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AgentEvent, AgentId } from '../../core/protocol';
import { AGENT_IDS, AGENT_META } from '../agents/agent-meta';
import { Run, isSubagent } from '../runs/run';
import { RunsService } from '../runs/runs.service';
import { UiService } from './ui.service';
import { t } from '../../i18n/translate';

export type ToastTone = 'done' | 'run' | 'wait' | 'fail' | 'muted';

/** A toast (board `Notices`): bottom right, gone after a few seconds unless `sticky`. */
export interface Toast {
  id: number;
  tone: ToastTone;
  agent: AgentId | null;
  title: string;
  sub: string;
  action: { label: string; run: () => void } | null;
  sticky: boolean;
}

/** Board `Notices`: "bottom right, 5 s". */
export const TOAST_MS = 5000;
const MAX_TOASTS = 4;

const short = (agent: AgentId) => AGENT_META[agent].name.replace(/ (Code|CLI)$/, '');

/**
 * Toasts of the whole app. Run events become toasts only when the user is not looking at
 * that conversation: what the chat already shows is not repeated.
 */
@Injectable({ providedIn: 'root' })
export class NoticesService {
  private readonly backend = inject(AgentBackend);
  private readonly runs = inject(RunsService);
  private readonly ui = inject(UiService);
  readonly toasts = signal<Toast[]>([]);
  /** Chat banners the user closed this session (`ChatBanners` keys). */
  readonly hiddenBanners = signal<ReadonlySet<string>>(new Set());
  private next = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  constructor() {
    void this.backend.onEvent((e) => this.on(e)).catch(() => {});
  }

  push(toast: Omit<Toast, 'id' | 'sticky'> & { sticky?: boolean }): number {
    const id = this.next++;
    this.toasts.update((list) => {
      const kept = [...list, { ...toast, id, sticky: !!toast.sticky }];
      // The oldest goes first when too many pile up.
      for (const gone of kept.slice(0, Math.max(0, kept.length - MAX_TOASTS))) this.clearTimer(gone.id);
      return kept.slice(-MAX_TOASTS);
    });
    if (!toast.sticky) this.timers.set(id, setTimeout(() => this.dismiss(id), TOAST_MS));
    // The app is in the background: the OS says it too (the toast waits for the user's return).
    if (this.away()) void this.backend.notify(toast.title, toast.sub).catch(() => false);
    return id;
  }

  dismiss(id: number): void {
    this.clearTimer(id);
    this.toasts.update((list) => list.filter((x) => x.id !== id));
  }

  hideBanner(key: string): void {
    this.hiddenBanners.update((s) => new Set([...s, key]));
  }

  /** The pointer is on it: it waits until the pointer leaves. */
  hold(id: number): void {
    this.clearTimer(id);
  }

  release(id: number): void {
    const toast = this.toasts().find((x) => x.id === id);
    if (toast && !toast.sticky && !this.timers.has(id)) this.timers.set(id, setTimeout(() => this.dismiss(id), TOAST_MS));
  }

  /** A failed project check, seen from elsewhere (called by `CheckService`). */
  checkFailed(runId: string, command: string, summary: string): void {
    const run = this.run(runId);
    if (!run || this.inView(run)) return;
    this.push({
      tone: 'fail', agent: run.agent, title: t('notice.checkFailed'), sub: summary ? `${command} · ${summary}` : command,
      action: { label: t('notice.log'), run: () => this.ui.pinLog(runId) },
    });
  }

  private on(e: AgentEvent): void {
    if (e.kind === 'turn_end' || e.kind === 'exit') {
      const status = (e.data as Record<string, unknown> | null)?.['status'];
      const run = this.run(e.runId);
      if (!run || run.parent || isSubagent(run) || this.inView(run)) return;
      if (status !== 'done' && status !== 'failed') return;
      const failed = status === 'failed';
      this.push({
        tone: failed ? 'fail' : 'done', agent: run.agent,
        title: t(failed ? 'notice.failed' : 'notice.finished', { agent: short(run.agent) }),
        sub: this.title(run),
        action: { label: t(failed ? 'notice.open' : 'notice.review'), run: () => this.ui.openRun(run.id, failed ? 'log' : 'changes') },
      });
    } else if (e.kind === 'bridge') {
      const data = (e.data ?? {}) as Record<string, unknown>;
      if (data['tool'] !== 'delegate_done') return;
      const parent = this.run(e.runId);
      const childId = typeof data['child'] === 'string' ? data['child'] : null;
      if (!parent || this.inView(parent)) return;
      const files = Array.isArray(data['filesChanged']) ? data['filesChanged'].length : 0;
      const conflicts = Array.isArray(data['conflicts']) ? data['conflicts'].length : 0;
      const status = data['status'];
      if (status !== 'done' && status !== 'conflict') return;
      const agent = AGENT_IDS.includes(data['agent'] as AgentId) ? (data['agent'] as AgentId) : parent.agent;
      this.push({
        tone: status === 'conflict' ? 'wait' : 'run', agent,
        title: t(status === 'conflict' ? 'notice.mergedConflicts' : 'notice.merged', { agent: short(agent) }),
        sub: status === 'conflict' ? t('notice.conflictFiles', { n: conflicts || files }) : t('notice.mergedFiles', { n: files }),
        action: { label: t('notice.open'), run: () => (childId ? this.ui.openAgentWindow(childId) : this.ui.openRun(parent.id)) },
      });
    }
  }

  /** The window is hidden or another app has the focus. */
  private away(): boolean {
    return typeof document !== 'undefined' && (document.visibilityState === 'hidden' || !document.hasFocus());
  }

  /** The conversation is on screen, in a window the user is looking at. */
  private inView(run: Run): boolean {
    const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
    return visible && this.ui.screen() === 'chat' && this.runs.selected()?.thread === run.thread;
  }

  private run(id: string): Run | undefined {
    return this.runs.runs().find((r) => r.id === id);
  }

  /** The conversation's name: the first line of the request that started it. */
  private title(run: Run): string {
    const first = this.runs.runs().filter((r) => r.thread === run.thread && !r.parent).sort((a, b) => a.startedAt - b.startedAt)[0] ?? run;
    const line = first.prompt.split('\n')[0].trim();
    return line.length > 60 ? line.slice(0, 59) + '…' : line;
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
  }
}
