import { Component, computed, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Run } from '../../../services/runs/run';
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
import { middleTruncate } from './tool-step';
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

@Component({
  selector: 'tg-chat-turn',
  imports: [NgTemplateOutlet, AgentAvatar, Delegations, Markdown, Mascot, PlanCard, UserMessage],
  template: `

    <ng-template #step let-st>
      @if (st.head; as head) {
        <li class="cl-step" [attr.data-state]="st.state">
          <div class="cl-head">
            <svg class="cl-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3"/></svg>
            <b>{{ head.name }}</b>@if (head.arg !== null) {<span class="cl-arg" [title]="head.arg">(@let parts = argParts(head.arg, head.name);<span class="cl-arg-prefix">{{ parts[0] }}</span><span class="cl-arg-file">{{ parts[1] }})</span></span>}
          </div>
          @if (st.diff; as diff) {
            <div class="cl-result">└ +{{ diff.added }} −{{ diff.removed }}</div>
            <div class="cl-diff" [title]="diff.path">
              @for (line of diff.lines; track $index) {
                <div class="cl-diff-line" [attr.data-sign]="line.sign">{{ line.sign }} {{ line.text }}</div>
              }
              @if (diff.more) { <div class="cl-more">{{ t('conversation.moreLines', { n: diff.more }) }}</div> }
            </div>
          } @else if (st.result) {
            <div class="cl-result" [title]="st.result">└ {{ st.result }}</div>
          }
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
        <span class="pill" [attr.data-status]="turnStatus(tr)">
          @switch (turnStatus(tr)) {
            @case ('running') { <span class="spin" aria-hidden="true"></span> }
            @default { <span class="pill-dot" aria-hidden="true"></span> }
          }
          {{ turnLabel[turnStatus(tr)] }}
        </span>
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
          @case ('text') { <tg-markdown [animate]="last && tr.status === 'running'" class="msg-agent" [class.typing]="last && tr.status === 'running'" [text]="seg.text" /> }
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
  protected readonly copied = signal<string | null>(null);
  /** First-token wait: Tegi holds the reply slot until the answer starts. */
  protected readonly waiting = computed(() => waitingFirstToken(this.run(), this.segments(), this.chat.runs.now()));

  /** Path-like arguments split into a clipped folder prefix and a bold file name; anything else stays whole. */
  protected argParts(arg: string, tool: string): [string, string] {
    if (tool === 'Bash' || /\s|:\/\//.test(arg)) return [arg, ''];
    const text = middleTruncate(arg);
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
