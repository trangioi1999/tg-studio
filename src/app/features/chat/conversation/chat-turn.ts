import { Component, computed, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Run, TurnStat } from '../../../services/runs/run';
import { liveTokens, quotaText, tokenLine } from '../dock/live-status';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { copyText } from '../../../shared/utils/clipboard';
import { fmtDuration, fmtNumber, fmtUsd } from '../../../shared/utils/format';
import { Markdown, plainText } from '../../../shared/ui/markdown';
import { costOf } from '../../../services/usage/pricing';
import { turnStart } from '../../../services/runs/run';
import { Delegations } from './delegations';
import { PROGRESS_KEY, lineText } from './describe-line';
import { t } from '../../../i18n/translate';
import { UserMessage } from './user-message';
import { WorkStep, segmentsOf } from './timeline';
import { middleTruncate, relativePath, toolKind, toolLabel } from './tool-step';
import { TURN_STATUS_LABEL, turnStatus, waitingFirstToken } from './turn-status';
import { Mascot } from '../../../shared/ui/mascot';
import { ChatState } from '../chat.state';
import { PlanCard } from '../plan/plan-card';

/** One run of the conversation: the user's message, then what the agent said and did. */
const EDITS = new Set(['Update', 'Write', 'Edit', 'Delete', 'Move', 'MultiEdit']);

/** "7 steps · 5 files": the steps of a work log and the files it changed. */
export function workSummary(steps: WorkStep[]): { steps: number; files: number } {
  const files = new Set<string>();
  for (const st of steps) {
    const path = st.diff?.path ?? (st.head && EDITS.has(st.head.name) ? st.head.arg : null);
    if (path) files.add(path);
  }
  return { steps: steps.filter((st) => st.state !== 'note').length, files: files.size };
}

export interface AnswerStat { time: string | null; tokens: string | null; quota: string | null; title: string }

/** "1m 12s · ↑ 165k · ↓ 41k · 8.3M token · 3%" under an answer; null when the question left no numbers. */
export function answerStat(r: Run, s: TurnStat | undefined): AnswerStat | null {
  if (!s) return null;
  const time = s.ms !== undefined ? fmtDuration(s.ms) : null;
  const u = s.usage;
  const hasUsage = !!u && u.inputTokens + u.cachedInputTokens + u.outputTokens > 0;
  const tokens = hasUsage ? tokenLine(u.inputTokens, u.cachedInputTokens, u.outputTokens) : s.live ? liveTokens(s.live) : null;
  const quota = quotaText(s.quota);
  if (!time && !tokens) return null;
  const title = hasUsage
    ? t('conversation.turnStatTitle', { input: fmtNumber(u.inputTokens), cached: fmtNumber(u.cachedInputTokens), output: fmtNumber(u.outputTokens) })
    : t('conversation.turnStatTime');
  return { time, tokens, quota, title };
}

@Component({
  selector: 'tg-chat-turn',
  imports: [NgTemplateOutlet, AgentAvatar, Delegations, Markdown, Mascot, PlanCard, UserMessage],
  template: `

    <ng-template #step let-st>
      @if (st.head; as head) {
        <li class="cl-step" [attr.data-state]="st.state" [attr.data-kind]="toolKind(head.name)">
          <span class="cl-ic" aria-hidden="true">
            <svg class="ic" viewBox="0 0 24 24">
              @switch (toolKind(head.name)) {
                @case ('run') { <rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m7.5 10 2.5 2-2.5 2M12.5 15h4"/> }
                @case ('read') { <path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5M9 13h6M9 16.5h4"/> }
                @case ('edit') { <path d="M4.5 19.5h4l10-10-4-4-10 10z"/><path d="m13 7 4 4"/> }
                @case ('search') { <circle cx="11" cy="11" r="6"/><path d="m19.5 19.5-4-4"/> }
                @case ('web') { <circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c2.6 3 2.6 13 0 16M12 4c-2.6 3-2.6 13 0 16"/> }
                @case ('agent') { <circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.4-3 2.7-5 5.5-5s5.1 2 5.5 5M15.5 5.6a3 3 0 0 1 0 5.8M17.5 14.3c1.7.6 2.8 2.3 3 4.7"/> }
                @case ('todo') { <path d="M10 6.5h10M10 12h10M10 17.5h10"/><path d="m4 6.5 1.3 1.3L7.5 5.5M4 12l1.3 1.3L7.5 11M4 17.5l1.3 1.3 2.2-2.3"/> }
                @default { <circle cx="12" cy="12" r="3.5"/> }
              }
            </svg>
          </span>
          <div class="cl-body">
            <div class="cl-head">
              @if (head.desc) {
                <span class="cl-title" [title]="head.desc">{{ head.desc }}</span>
              } @else {
                <span class="cl-name">{{ toolLabel(head.name) }}</span>
                @if (head.arg !== null) {<span class="cl-arg" [title]="head.arg">@let parts = argParts(head.arg, head.name);<span class="cl-arg-prefix">{{ parts[0] }}</span><span class="cl-arg-file">{{ parts[1] }}</span></span>}
              }
              @switch (st.state) {
                @case ('running') { <span class="spin cl-state" aria-hidden="true"></span> }
                @case ('failed') { <svg class="ic cl-state" viewBox="0 0 24 24" [attr.aria-label]="t('conversation.toolFailed')" role="img"><path d="M7 7l10 10M17 7 7 17"/></svg> }
              }
            </div>
            @if (head.desc && head.arg !== null) {
              <div class="cl-cmd" [title]="head.arg"><span class="cl-cmd-tool">{{ toolLabel(head.name) }}</span><span class="cl-cmd-text">{{ firstLine(head.arg) }}</span></div>
            }
          @if (st.diff; as diff) {
            <div class="cl-result"><span class="cl-add">+{{ diff.added }}</span> <span class="cl-del">−{{ diff.removed }}</span></div>
            <div class="cl-diff" [title]="diff.path">
              @for (line of diff.lines; track $index) {
                <div class="cl-diff-line" [attr.data-sign]="line.sign">{{ line.sign }} {{ line.text }}</div>
              }
              @if (diff.more) { <div class="cl-more">{{ t('conversation.moreLines', { n: diff.more }) }}</div> }
            </div>
          } @else if (st.result) {
            <div class="cl-result" [title]="st.result">{{ st.result }}</div>
          }
          </div>
        </li>
      } @else {
        <li class="cl-legacy" [attr.data-state]="st.state">
          <span class="step-mark" aria-hidden="true">@switch (st.state) { @case ('done') { <svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> } @case ('failed') { <svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg> } @default { <span class="pill-dot" aria-hidden="true"></span> } }</span>
          <span class="mono ellipsis" [title]="st.text">{{ st.text }}</span>
        </li>
      }
    </ng-template>
    @let tr = run();
    <tg-user-message [text]="tr.prompt" />
    <article class="turn">
      <header class="turn-who">
        <tg-agent-avatar [agent]="tr.agent" [size]="24" />
        <strong [title]="meta[tr.agent].name">{{ shortName(tr) }}</strong>
        @if (tr.account && tr.account !== 'default') { <span class="ac-chip"><span class="ac-ini xs" aria-hidden="true">{{ chat.accounts.label(tr.agent, tr.account).charAt(0).toUpperCase() }}</span><span class="ac-chip-name">{{ chat.accounts.label(tr.agent, tr.account) }}</span></span> }
        <span class="turn-meta mono" [title]="permLabel(tr)">{{ tr.model ? tr.model + ' · ' : '' }}{{ duration(tr) }}@if (tr.credits; as c) { · <span [title]="creditsTitle(tr)">{{ fmtCredits(c.turn) }} credit</span> } @else if (costOf(tr) !== null) { · {{ usd(costOf(tr)) }} }</span>
        <span class="spacer"></span>
        @if (turnStatus(tr) !== 'waiting') {
          <span class="pill" [attr.data-status]="turnStatus(tr)">
            @switch (turnStatus(tr)) {
              @case ('running') { <span class="spin" aria-hidden="true"></span> }
              @default { <span class="pill-dot" aria-hidden="true"></span> }
            }
            {{ turnLabel[turnStatus(tr)] }}
          </span>
        }
      </header>
      @if (tr.status === 'running' && tr.progress; as p) {
        <div class="turn-progress" [attr.title]="p.note ?? ''">
          <span class="ellipsis">{{ p.step }}</span>
          @if (p.pct !== null) {
            <span class="meter" role="meter" [attr.aria-label]="t('conversation.progress')" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="p.pct"><span [style.width.%]="p.pct"></span></span>
            <span class="mono dim">{{ p.pct }}%</span>
          }
        </div>
      }
      @if (planAt() < 0 && tr.plan.length) { <tg-plan-card [run]="tr" /> }
      @for (seg of segments(); track $index; let last = $last) {
        @switch (seg.kind) {
          @case ('user') { <tg-user-message [text]="seg.text" /> }
          @case ('text') { <tg-markdown class="msg-agent" [class.typing]="last && tr.status === 'running'" [text]="seg.text" /> }
          @case ('work') {
            @if (!seg.live && !tr.permissions.length) {
              <!-- Board ChatDark: a finished work log folds to one line. -->
              @let sum = workSummary(seg.steps);
              <details class="cl-done" [attr.aria-label]="t('conversation.workLog')">
                <summary>
                  <svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
                  <span>{{ workCount() === 1 && duration(tr) ? t('conversation.workedFor', { time: duration(tr) }) : t('conversation.worked') }} · {{ t('conversation.nSteps', { n: sum.steps }) }}@if (sum.files) { · {{ t('common.files', { n: sum.files }) }} }@if (seg.failed) { · <span class="cl-done-fail">{{ t('conversation.stepErrors', { n: seg.failed }) }}</span> }</span>
                </summary>
                <ol class="cl-list">
                  @for (st of seg.steps; track $index) {
                    <ng-container [ngTemplateOutlet]="step" [ngTemplateOutletContext]="{ $implicit: st }" />
                  }
                </ol>
              </details>
            } @else {
            <section class="cl-work" [attr.aria-label]="t('conversation.workLog')">
              @if (seg.live) {
                <div class="cl-live">
                  @if (tr.permissions.length) {
                    <span class="pill-dot wait-dot" aria-hidden="true"></span><span class="ellipsis">{{ t('conversation.waitingStep', { step: seg.steps.at(-1)?.text ?? '' }) }}</span>
                  } @else {
                    <span class="ellipsis">{{ seg.steps.at(-1)?.text }}</span>
                  }
                </div>
              }
              @if (seg.steps.length > 3) {
                <details class="cl-earlier">
                  <summary>{{ t('conversation.earlierSteps', { n: seg.steps.length - 3 }) }}@if (seg.failed) { · {{ t('conversation.stepErrors', { n: seg.failed }) }} }</summary>
                  <ol class="cl-list">
                    @for (st of seg.steps.slice(0, -3); track $index) {
                      <ng-container [ngTemplateOutlet]="step" [ngTemplateOutletContext]="{ $implicit: st }" />
                    }
                  </ol>
                </details>
              }
              <ol class="cl-list">
                @for (st of seg.steps.slice(-3); track $index) {
                  <ng-container [ngTemplateOutlet]="step" [ngTemplateOutletContext]="{ $implicit: st }" />
                }
              </ol>
            </section>
            }
          }
          @case ('delegate') { <tg-delegations [parent]="tr" [only]="seg.refs" [subagents]="$index === lastDelegate() ? true : null" /> }
        }
        @if ($index === planAt() && tr.plan.length) { <tg-plan-card [run]="tr" /> }
        @if (answers()[$index]; as answer) {
          <div class="answer-actions">
            <button class="act-btn" [class.done]="copied() === tr.id + ':' + $index + ':plain'" (click)="copyAnswer(tr.id, $index, answer, false)">
              @if (copied() === tr.id + ':' + $index + ':plain') { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>{{ t('common.copied') }} } @else { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>{{ t('common.copy') }} }
            </button>
            <button class="act-btn" [class.done]="copied() === tr.id + ':' + $index + ':md'" (click)="copyAnswer(tr.id, $index, answer, true)">
              @if (copied() === tr.id + ':' + $index + ':md') { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>{{ t('common.copied') }} } @else { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>{{ t('conversation.copyMarkdown') }} }
            </button>
            @if (stats()[$index]; as s) {
              <span class="ans-stat mono" [title]="s.title">
                @if (s.time) { <span class="ans-stat-item"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2.5"/></svg>{{ s.time }}</span> }
                @if (s.tokens) { <span class="ans-stat-item">{{ s.tokens }}</span> }
                @if (s.quota) { <span class="ans-stat-item" [title]="t('conversation.turnQuotaTitle')">{{ s.quota }}</span> }
              </span>
            }
          </div>
        }
      }
      @if (waiting()) {
        <div class="tgw" role="status">
          <tg-mascot pose="thinking" [size]="32" />
          <span class="tgw-dot" aria-hidden="true"></span>
          <span class="ellipsis">{{ tr.progress?.step ?? t('conversation.waitFirst', { agent: meta[tr.agent].name }) }}</span>
          <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
        </div>
      }
      <tg-delegations [parent]="tr" [except]="placed()" [subagents]="lastDelegate() < 0 ? null : false" />
      @if (turnStatus(tr) === 'failed') { <div class="turn-error" role="alert">{{ failureOf(tr) }}</div> }
    </article>
  `,
})
export class ChatTurn {
  protected readonly workSummary = workSummary;
  /** How many work logs the turn has: "Worked for" uses the turn's time only when there is one. */
  protected readonly workCount = computed(() => this.segments().filter((s) => s.kind === 'work').length);
  protected readonly chat = inject(ChatState);
  protected readonly meta = AGENT_META;
  readonly run = input.required<Run>();
  protected readonly usd = fmtUsd;
  protected readonly t = t;
  protected readonly turnLabel = TURN_STATUS_LABEL;
  protected readonly turnStatus = turnStatus;
  /** A live progress report already shows as the bar above; the Log keeps its line. */
  protected readonly segments = computed(() => segmentsOf(this.run().lines.filter((l) => l.key !== PROGRESS_KEY), this.run().status === 'running'));
  /** The plan card goes after the agent's first words, as on board `Chat`; before everything when it said nothing yet. */
  protected readonly planAt = computed(() => this.segments().findIndex((s) => s.kind === 'text'));
  /** Delegations shown where they were made, so the block at the end of the run skips them. */
  protected readonly placed = computed(() => this.segments().flatMap((s) => (s.kind === 'delegate' ? s.refs : [])));
  /** The run's last delegation block: the agent's own subagents join it, having no marker of their own. */
  protected readonly lastDelegate = computed(() => this.segments().map((s) => s.kind).lastIndexOf('delegate'));
  /** Where each finished answer ends (the text since the last user message), by segment. */
  protected readonly answers = computed(() => {
    const segs = this.segments();
    const ends: Record<number, string> = {};
    let texts: string[] = [];
    segs.forEach((seg, i) => {
      if (seg.kind === 'user') texts = [];
      if (seg.kind !== 'text') return;
      texts.push(seg.text);
      const next = segs.slice(i + 1).find((x) => x.kind !== 'work' && x.kind !== 'delegate');
      const finished = next ? next.kind === 'user' : this.run().status !== 'running';
      if (finished && (!next || next.kind === 'user')) {
        ends[i] = texts.join('\n\n');
        texts = [];
      }
    });
    return ends;
  });
  /** Time and tokens of the question each finished answer belongs to, by segment. */
  protected readonly stats = computed(() => {
    const r = this.run();
    const answers = this.answers();
    const out: Record<number, AnswerStat> = {};
    let k = 0;
    this.segments().forEach((seg, i) => {
      if (seg.kind === 'user') k++;
      const s = i in answers ? answerStat(r, r.turnStats?.[k]) : null;
      if (s) out[i] = s;
    });
    return out;
  });
  protected readonly copied = signal<string | null>(null);
  /** First-token wait: Tegi holds the reply slot until the answer starts. */
  protected readonly waiting = computed(() => waitingFirstToken(this.run(), this.segments(), this.chat.runs.now()));

  protected readonly toolKind = toolKind;
  protected readonly toolLabel = toolLabel;

  /** A multi-line command shows its first line; the tooltip keeps all of it. */
  protected firstLine(text: string): string {
    const lines = text.trim().split(/\r?\n/);
    return lines.length > 1 ? `${lines[0]} …` : lines[0];
  }

  /** Path-like arguments strip the project/worktree root and split into a clipped folder prefix and a bold file name; anything else stays whole. */
  protected argParts(arg: string, tool: string): [string, string] {
    if (tool === 'Bash' || /\s|:\/\//.test(arg)) return [this.firstLine(arg), ''];
    const r = this.run();
    const text = middleTruncate(relativePath(arg, [r.cwd, r.project]));
    const slash = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
    return [text.slice(0, slash + 1), text.slice(slash + 1)];
  }

  protected async copyAnswer(runId: string, index: number, markdown: string, asMarkdown: boolean): Promise<void> {
    if (!(await copyText(asMarkdown ? markdown : plainText(markdown)))) return;
    const key = `${runId}:${index}:${asMarkdown ? 'md' : 'plain'}`;
    this.copied.set(key);
    setTimeout(() => this.copied() === key && this.copied.set(null), 1500);
  }

  /** Board `Chat`: "Claude", not "Claude Code"; the full name stays in the tooltip. */
  protected shortName(r: Run): string {
    return AGENT_META[r.agent].name.replace(/ (Code|CLI)$/, '');
  }

  /** What the run may do and where, now in the meta's tooltip (the composer chips show it). */
  protected permLabel(r: Run): string {
    if (!r.task || r.perm === 'read') return t('conversation.permRead');
    const where = t(r.place === 'direct' ? 'conversation.placeDirect' : 'conversation.placeDraft');
    return `${t(r.perm === 'auto' ? 'conversation.permAuto' : 'conversation.permAsk')} · ${where}`;
  }

  protected failureOf(r: Run): string {
    const last = [...r.lines].reverse().find((l) => l.tone === 'error');
    return last ? lineText(last) : t('conversation.turnFailed');
  }

  protected fmtCredits(n: number): string {
    return fmtNumber(n, { maximumFractionDigits: 2 });
  }

  /** Kiro shows credits per answer; the session total and its rough USD stay in the tooltip. */
  protected creditsTitle(r: Run): string {
    const c = r.credits!;
    const usd = this.costOf(r);
    const text = t('conversation.creditsTitle', { turn: this.fmtCredits(c.turn), total: this.fmtCredits(c.total) });
    return usd !== null ? `${text} ${t('conversation.creditsUsd', { usd: this.usd(usd) })}` : text;
  }

  protected costOf(r: Run): number | null {
    return costOf(r.agent, r.usage, r.startedAt, r.model).usd;
  }

  protected duration(r: Run): string {
    return fmtDuration(Math.max(0, (r.endedAt ?? this.chat.runs.now()) - turnStart(r)));
  }
}
