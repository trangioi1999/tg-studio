import { Component, inject } from '@angular/core';
import { computed } from '@angular/core';
import { LiveTokens } from '../../../core/protocol';
import { turnIndex, turnStart, Run } from '../../../services/runs/run';
import { TurnQuota, quotaPercent } from '../../../services/runs/quota';
import { fmtDuration, fmtTokens } from '../../../shared/utils/format';
import { segmentsOf } from '../conversation/timeline';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** "↑ new · ↓ out · total token": `~` marks a count the core estimated from the text; the input
 * side is unknown for ACP agents. The total adds the cache reads (Claude). */
export function liveTokens(n: LiveTokens, quota?: TurnQuota | null): string {
  const mark = n.estimated ? '~' : '';
  const tokens = n.inputTokens === null
    ? `↓ ${mark}${fmtTokens(n.outputTokens)} token`
    : tokenLine(n.inputTokens, n.cachedInputTokens ?? 0, n.outputTokens, mark);
  const pct = quotaText(quota);
  return pct ? `${tokens} · ${pct}` : tokens;
}

/** "↑ 165k · ↓ 41k · 8.3M token": new input (cache writes in), output, then everything with cache reads. */
export function tokenLine(input: number, cached: number, output: number, mark = ''): string {
  return `↑ ${mark}${fmtTokens(input)} · ↓ ${mark}${fmtTokens(output)} · ${mark}${fmtTokens(input + cached + output)} token`;
}

/** "3.00%" of the plan a question used (2 decimal places); "<0.01%" below 0.01%; null without a reading. */
export function quotaText(quota: TurnQuota | null | undefined): string | null {
  const pct = quotaPercent(quota);
  return pct === null ? null : pct < 0.01 ? '<0.01%' : `${pct.toFixed(2)}%`;
}

/** What the selected run is doing right now, as the strip on top of the composer block. */
@Component({
  selector: 'tg-live-status',
  imports: [],
  template: `
@if (live(); as l) {
  <div class="cx-tray mono" role="status">
    <span class="cx-mark" aria-hidden="true">✻</span>
    <span class="ellipsis step" [title]="l.step">{{ l.step }}</span>
    <span class="dim clock" [title]="t('conversation.turnQuotaTitle')">{{ duration(l.run) }}@if (l.run.live; as lt) { · {{ tokens(l.run, lt) }} }</span>
    <span class="grow"></span>
    <kbd class="cx-key esc" [title]="t('chat.dock.escTip')">esc</kbd>
  </div>
}
  `,
})
export class LiveStatus {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected readonly live = computed(() => {
    const r = this.chat.run();
    // While an approval card is up it says what is waiting; a second line would repeat it.
    if (!r || r.status !== 'running' || r.permissions.length) return null;
    const last = segmentsOf(r.lines, true).at(-1);
    let step = t('chat.dock.thinking');
    if (r.progress) step = r.progress.step;
    else if (last?.kind === 'work') step = last.steps.at(-1)?.text ?? step;
    else if (last?.kind === 'text') step = t('chat.dock.writing');
    return { run: r, step };
  });

  protected tokens(r: Run, n: LiveTokens): string {
    return liveTokens(n, r.turnStats?.[turnIndex(r)]?.quota);
  }

  protected duration(r: Run): string {
    return fmtDuration(Math.max(0, (r.endedAt ?? this.chat.runs.now()) - turnStart(r)));
  }
}
