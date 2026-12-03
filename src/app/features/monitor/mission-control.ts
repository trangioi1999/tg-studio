import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { fmtTokens, fmtUsd } from '../../shared/utils/format';
import { RunsService } from '../../services/runs/runs.service';
import { Run } from '../../services/runs/run';
import { ConsoleView, UiService } from '../../services/app/ui.service';
import { AGENT_META } from '../../services/agents/agent-meta';
import { Mascot } from '../../shared/ui/mascot';
import { t } from '../../i18n/translate';

interface QueueItem {
  key: string;
  kind: 'approve' | 'review' | 'commit';
  run: Run;
  detail: string;
  view: ConsoleView;
}

/** The previous monitor's session KPIs, kept as one compact row on the board. */
@Component({
  selector: 'tg-mission-control',
  imports: [Mascot],
  template: `
    @if (stats().length || needs()) {
      <div class="ab-kpis">
        <dl class="ab-stats" [attr.aria-label]="t('board.sessionAria')">
          @for (s of stats(); track s.label) {
            <div [class.ab-attention]="s.attention"><dd>{{ s.value }}</dd><dt>{{ s.label }}</dt></div>
          }
        </dl>
        @if (needs(); as r) {
          <button class="ab-tegi" type="button" (click)="ui.openRun(r.id)">
            <tg-mascot pose="waiting" [size]="40" />
            <span><b>{{ t('board.needsYouAgent', { agent: short(r) }) }}</b><span>{{ t('board.allowFromCard') }}</span></span>
          </button>
        }
      </div>
    }
  `,
})
export class MissionControl {
  protected readonly t = t;
  protected readonly runs = inject(RunsService);
  protected readonly ui = inject(UiService);
  /** Board `Agents`: the strip ends with Tegi when an agent waits for an approval. */
  protected readonly needs = computed(() => this.runs.sessionRuns().find((r) => r.permissions.length) ?? null);
  protected short(r: Run): string {
    return AGENT_META[r.agent].name.replace(/ (Code|CLI)$/, '');
  }
  private readonly pending = signal<Record<string, number>>({});
  protected readonly waiting = computed(() => this.runs.sessionRuns().reduce((n, r) => n + r.permissions.length, 0));
  protected readonly reviewCount = computed(() => this.queue().filter(q => q.kind === 'review').length);
  protected readonly stats = computed(() => {
    const totals = this.runs.totals();
    return [
      { label: t('board.running'), n: this.runs.running().length, value: String(this.runs.running().length), attention: false },
      { label: t('board.waitingApproval'), n: this.waiting(), value: String(this.waiting()), attention: true },
      { label: t('board.toReview'), n: this.reviewCount(), value: String(this.reviewCount()), attention: false },
      { label: t('board.runs'), n: this.runs.sessionRuns().length, value: String(this.runs.sessionRuns().length), attention: false },
      { label: t('board.tokens'), n: totals.tokens, value: fmtTokens(totals.tokens), attention: false },
      { label: t('board.cost'), n: totals.costUsd ?? 0, value: fmtUsd(totals.costUsd), attention: false },
    ].filter(s => s.n > 0);
  });
  protected readonly queue = computed<QueueItem[]>(() => {
    const items: QueueItem[] = [];
    const session = this.runs.sessionRuns();
    for (const r of session) {
      if (r.permissions.length) {
        const title = r.permissions[0].toolCall.title ?? t('board.tool');
        items.push({ key: `a:${r.id}`, kind: 'approve', run: r, detail: title, view: 'log' });
      }
    }
    const choices = this.runs.choices();
    const chosen = new Set(Object.values(choices).map((c) => c.runId));
    for (const r of [...session].sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0))) {
      const files = this.pending()[r.id] ?? 0;
      const decided = r.group && choices[r.group];
      if (files > 0 && !decided && r.status !== 'running') {
        items.push({ key: `r:${r.id}`, kind: 'review', run: r, detail: t('board.files', { n: files }), view: r.group ? 'compare' : 'changes' });
      }
    }
    for (const [group, choice] of Object.entries(choices)) {
      // A composite has no run of its own: show it under the group's first run.
      const run = session.find((r) => (choice.runId ? r.id === choice.runId : r.group === group));
      if (run && !choice.commit) {
        const detail = t(choice.compositeId ? 'board.filesComposite' : 'board.filesApplied', { n: choice.files });
        items.push({ key: `c:${group}`, kind: 'commit', run, detail, view: 'compare' });
      }
    }
    // A parallel group needs one review, not one per agent.
    const seen = new Set<string>();
    return items.filter((q) => {
      if (q.kind !== 'review' || !q.run.group) return true;
      if (seen.has(q.run.group) || chosen.has(q.run.id)) return false;
      seen.add(q.run.group);
      const ready = items.filter((i) => i.kind === 'review' && i.run.group === q.run.group).length;
      q.detail = t('board.toCompare', { n: ready });
      return true;
    });
  });

  constructor() {
    effect(() => {
      const key = this.runs.sessionRuns().map(r => `${r.id}:${r.status}:${r.task}`).join();
      this.runs.choices();
      untracked(() => void this.loadPending(key));
    });
  }

  private loads = 0;

  private async loadPending(_key: string): Promise<void> {
    const ticket = ++this.loads;
    const done = this.runs.sessionRuns().filter((r) => r.task && r.status !== 'running');
    const counts = await Promise.all(done.map(async (r) => {
      try {
        return [r.id, (await this.runs.getDiff(r.id)).length] as const;
      } catch {
        return [r.id, 0] as const;
      }
    }));
    if (ticket === this.loads) this.pending.set(Object.fromEntries(counts));
  }
}
