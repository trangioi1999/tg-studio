import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { fmtDuration, fmtTokens, fmtUsd } from '../../shared/utils/format';
import { costOf } from '../../services/usage/pricing';
import { AgentId, FileDiff } from '../../core/protocol';
import { AGENT_META } from '../../services/agents/agent-meta';
import { RunsService } from '../../services/runs/runs.service';
import { Run, RUN_STATUS_LABEL } from '../../services/runs/run';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { Mixer } from './mixer';
import { plainText } from '../../shared/ui/markdown';
import { errorText } from '../../shared/utils/errors';
import { diffStats } from '../../shared/utils/diff-stats';
import { t } from '../../i18n/translate';

interface Summary {
  files: FileDiff[];
  added: number;
  removed: number;
}

/**
 * Side by side results of one prompt given to several agents. "Use this" applies a
 * whole run to the repo in one patch; the other worktrees can then be cleaned up.
 */
@Component({
  selector: 'tg-compare',
  imports: [AgentAvatar, Mixer],
  template: `
    <div class="review">
      <div class="cp-head">
        <span class="cp-title"><span class="st-lbl">{{ t('code.cmp.kicker', { n: runs().length }) }}</span><b class="ellipsis" [title]="prompt()">{{ prompt() }}</b></span>
        @if (anyRunning()) { <span class="dim">{{ t('code.cmp.waiting', { n: runningCount() }) }}</span> }
        <button class="btn sm" [disabled]="busy()" (click)="load()">{{ t('code.chg.reload') }}</button>
      </div>
      @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }

      @if (choice()) {
        <section class="commit-box" [attr.aria-label]="t('code.cmp.commitChosen')">
          @if (committed()) {
            <p class="ok-text" role="status">{{ t('code.cmp.committedFrom', { hash: committed()!, choice: choiceLabel() }) }}</p>
            @if (leftovers().length || hasComposite()) {
              <div><button class="btn ghost sm" [disabled]="busy()" (click)="cleanup()">{{ t('code.cmp.cleanup') }}</button></div>
            }
          } @else {
            <label class="field">
              <span>{{ t('code.cmp.appliedMessage', { choice: choiceLabel(), n: appliedFiles() }) }}</span>
              <textarea rows="2" [value]="message()" (input)="edited.set($any($event.target).value)"></textarea>
            </label>
            <div><button class="btn primary sm" [disabled]="busy() || !message().trim()" (click)="commit()">Commit</button></div>
          }
        </section>
      }

      <div class="compare-grid">
        @for (r of runs(); track r.id) {
          <article class="compare-card" [class.chosen]="chosen()?.id === r.id" [attr.aria-label]="t('code.cmp.resultOf', { agent: meta[r.agent].name })">
            <header class="compare-head">
              <tg-agent-avatar [agent]="r.agent" [size]="24" />
              <span class="compare-who"><b>{{ short(r.agent) }}</b><span class="ellipsis">{{ r.model || t('code.cmp.defaultModel') }}</span></span>
              <span class="pill" [attr.data-status]="r.status">{{ cap(statusLabel[r.status]) }}</span>
            </header>
            @if (summaries()[r.id]; as s) {
              <dl class="compare-stats">
                <div><dd>{{ duration(r) }}</dd><dt>{{ t('code.cmp.time') }}</dt></div>
                <div [title]="t('code.cmp.tokens') + ' ' + tokens(r)"><dd>{{ cost(r) }}</dd><dt>{{ t('code.cmp.cost') }}</dt></div>
                <div><dd>{{ s.files.length }}</dd><dt>{{ t('code.cmp.files') }}</dt></div>
                <div><dd><span class="plus">+{{ s.added }}</span> <span class="minus">−{{ s.removed }}</span></dd><dt>{{ t('code.cmp.lines') }}</dt></div>
              </dl>
              <ul class="compare-files">
                @for (f of s.files.slice(0, 8); track f.path) {
                  <li><span class="file-status" [attr.data-status]="f.status">{{ f.status }}</span><span class="ellipsis grow" [title]="f.path">{{ f.path }}</span><span class="compare-add mono">+{{ added(f) }}</span></li>
                } @empty {
                  <li class="dim">{{ !r.task ? t('code.cmp.draftDropped') : r.status === 'running' ? t('code.cmp.noChangesYet') : t('code.cmp.nothingPending') }}</li>
                }
                @if (s.files.length > 8) { <li class="dim">{{ t('code.cmp.moreFiles', { n: s.files.length - 8 }) }}</li> }
              </ul>
              @if (preview(s.files); as lines) {
                <div class="compare-diff mono" aria-hidden="true">@for (l of lines; track $index) {<div [attr.data-sign]="l[0]">{{ l }}</div>}</div>
              }
            } @else {
              <p class="dim compare-loading">{{ t('common.loading') }}</p>
            }
            @if (r.lastMessage) { <p class="compare-msg">{{ excerpt(plain(r.lastMessage)) }}</p> }
            <footer class="compare-actions">
              @if (confirming() === r.id) {
                <button class="btn compare-use compare-go" [disabled]="busy()" (click)="use(r)">{{ t('code.cmp.applyToRepo') }}</button>
                <button class="btn" [disabled]="busy()" (click)="confirming.set(null)">{{ t('code.cmp.never') }}</button>
              } @else {
                <button class="btn compare-use" [disabled]="!canUse(r)" [attr.title]="useHint(r)" (click)="confirming.set(r.id)">{{ t('code.cmp.useThis') }}</button>
                <button class="btn" (click)="review.emit(r.id)">{{ t('code.cmp.viewChanges') }}</button>
              }
            </footer>
          </article>
        }
      </div>
      @if (!choice()) {
        <p class="compare-note"><b>{{ t('code.cmp.notice') }}</b> <span>{{ t('code.cmp.noticeSub') }}</span></p>
      }

      @if (doneRuns().length > 1 || hasComposite()) {
        <tg-mixer [group]="group()" [runs]="doneRuns()" [diffs]="diffMap()" />
      }
    </div>
  `,
})
export class Compare {
  private readonly runsService = inject(RunsService);
  readonly group = input.required<string>();
  /** Asks the console to open this run's hunk review. */
  readonly review = output<string>();

  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly statusLabel = RUN_STATUS_LABEL;
  protected readonly runs = computed(() => this.runsService.groupRuns(this.group()));
  protected readonly prompt = computed(() => this.runs()[0]?.prompt ?? '');
  protected readonly runningCount = computed(() => this.runs().filter((r) => r.status === 'running').length);
  protected readonly anyRunning = computed(() => this.runningCount() > 0);
  protected readonly summaries = signal<Record<string, Summary>>({});
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly confirming = signal<string | null>(null);
  protected readonly choice = computed(() => this.runsService.choices()[this.group()] ?? null);
  protected readonly chosenId = computed(() => this.choice()?.runId ?? null);
  protected readonly chosen = computed(() => this.runs().find((r) => r.id === this.chosenId()) ?? null);
  protected readonly appliedFiles = computed(() => this.choice()?.files ?? 0);
  protected readonly committed = computed(() => this.choice()?.commit ?? null);
  protected readonly edited = signal<string | null>(null);
  protected readonly choiceLabel = computed(() => (this.chosen() ? t('code.cmp.agentVersion', { agent: AGENT_META[this.chosen()!.agent].name }) : t('code.cmp.mixVersion')));
  protected readonly message = computed(() => this.edited() ?? (this.chosen() ? suggestMessage(this.chosen()) : t('code.cmp.mixMessage', { prompt: this.prompt() }).slice(0, 72)));
  protected readonly hasComposite = computed(() => !!this.runsService.composites()[this.group()]);
  protected readonly doneRuns = computed(() => this.runs().filter((r) => r.task && r.status !== 'running'));
  protected readonly diffMap = computed(() => Object.fromEntries(Object.entries(this.summaries()).map(([id, s]) => [id, s.files])));
  protected readonly leftovers = computed(() => this.runs().filter((r) => r.task && r.status !== 'running'));

  constructor() {
    // Reload when the group changes and whenever one of its runs changes status.
    effect(() => {
      this.group();
      this.runs().map((r) => `${r.id}:${r.status}:${r.task}`).join();
      untracked(() => void this.load());
    });
    effect(() => {
      this.group();
      untracked(() => {
        this.edited.set(null);
        this.confirming.set(null);
      });
    });
  }

  protected canUse(r: Run): boolean {
    const files = this.summaries()[r.id]?.files.length ?? 0;
    return !this.busy() && !this.choice() && r.task && r.status !== 'running' && files > 0;
  }

  protected useHint(r: Run): string | null {
    if (this.choice()) return t('code.cmp.alreadyChosen');
    if (r.status === 'running') return t('code.cmp.waitAgent');
    if (!(this.summaries()[r.id]?.files.length ?? 0)) return t('code.cmp.noChanges');
    return null;
  }

  private loads = 0;
  /** The error shown is the stale-read notice, cleared by the next good load. */
  private staleError: string | null = null;

  protected async load(): Promise<void> {
    const ticket = ++this.loads;
    const runs = this.runs();
    const before = this.summaries();
    const failed: string[] = [];
    const next: Record<string, Summary> = {};
    await Promise.all(runs.map(async (r) => {
      if (!r.task) {
        next[r.id] = { files: [], added: 0, removed: 0 };
        return;
      }
      try {
        const files = await this.runsService.getDiff(r.id);
        next[r.id] = { files, ...diffStats(files) };
      } catch {
        // Not "no changes": keep the last read, and say so.
        next[r.id] = before[r.id] ?? { files: [], added: 0, removed: 0 };
        failed.push(AGENT_META[r.agent].name);
      }
    }));
    // A slower, older load must not replace a newer one (switching groups quickly).
    if (ticket !== this.loads) return;
    this.summaries.set(next);
    if (failed.length) this.error.set((this.staleError = t('code.cmp.stale', { agents: failed.join(', ') })));
    else if (this.staleError && this.error() === this.staleError) this.error.set(null);
  }

  protected async use(r: Run): Promise<void> {
    await this.guard(async () => {
      await this.runsService.useRun(this.group(), r.id);
      this.confirming.set(null);
      await this.load();
    });
  }

  protected async commit(): Promise<void> {
    await this.guard(async () => {
      await this.runsService.commitChoice(this.group(), this.message().trim());
    });
  }

  protected async cleanup(): Promise<void> {
    await this.guard(async () => {
      for (const r of this.leftovers()) await this.runsService.discardWorktree(r.id);
      await this.runsService.dropComposite(this.group());
      await this.load();
    });
  }

  /** Board `Compare`: "Claude", not "Claude Code". */
  protected short(agent: AgentId): string {
    return AGENT_META[agent].name.replace(/ (Code|CLI)$/, '');
  }

  /** Status pills start with a capital, as on the board ("Done"). */
  protected cap(text: string): string {
    return text.charAt(0).toLocaleUpperCase() + text.slice(1);
  }

  protected plain(markdown: string): string {
    return plainText(markdown);
  }

  protected added(f: FileDiff): number {
    return f.hunks.reduce((n, h) => n + h.added, 0);
  }

  /** The first lines of the first hunk, as the board's diff peek (up to six). */
  protected preview(files: FileDiff[]): string[] | null {
    const hunk = files.find((f) => !f.binary && f.hunks.length)?.hunks[0];
    if (!hunk) return null;
    return hunk.lines.filter((l) => /^[ +-]/.test(l)).slice(0, 6);
  }

  protected tokens(r: Run): string {
    const u = r.usage;
    return u ? fmtTokens(u.inputTokens + u.cachedInputTokens + u.outputTokens) : '—';
  }

  protected cost(r: Run): string {
    if (!r.usage) return '—';
    return fmtUsd(costOf(r.agent as AgentId, r.usage, r.startedAt).usd);
  }

  protected duration(r: Run): string {
    return fmtDuration((r.endedAt ?? Date.now()) - r.startedAt);
  }

  protected excerpt(text: string): string {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > 280 ? flat.slice(0, 279) + '…' : flat;
  }

  private async guard(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}

/** First line of the chosen agent's last message, else the prompt. Does not follow the UI language. */
export function suggestMessage(run: Run | null): string {
  if (!run) return '';
  const line = run.lastMessage.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? run.prompt;
  return line.length > 72 ? line.slice(0, 71) + '…' : line;
}
