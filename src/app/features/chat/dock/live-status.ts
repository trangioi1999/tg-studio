import { Component, inject } from '@angular/core';
import { computed } from '@angular/core';
import { LiveTokens } from '../../../core/protocol';
import { turnStart, Run } from '../../../services/runs/run';
import { fmtDuration, fmtTokens } from '../../../shared/utils/format';
import { segmentsOf } from '../conversation/timeline';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** `~` marks a count the core estimated from the text; the input side is unknown for ACP agents. */
export function liveTokens(n: LiveTokens): string {
  const mark = n.estimated ? '~' : '';
  return `${n.inputTokens === null ? '' : `↑ ${mark}${fmtTokens(n.inputTokens)} · `}↓ ${mark}${fmtTokens(n.outputTokens)} token`;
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
    <span class="dim clock">{{ duration(l.run) }}@if (l.run.live; as lt) { · {{ tokens(lt) }} }</span>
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

  protected tokens(n: LiveTokens): string {
    return liveTokens(n);
  }

  protected duration(r: Run): string {
    return fmtDuration(Math.max(0, (r.endedAt ?? this.chat.runs.now()) - turnStart(r)));
  }
}
