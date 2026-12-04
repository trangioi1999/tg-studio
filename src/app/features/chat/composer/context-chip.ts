import { Component, computed, inject } from '@angular/core';
import { AgentBackend } from '../../../core/backend';
import { ContextUsage } from '../../../core/protocol';
import { contextTone } from '../../../shared/utils/context';
import { fmtTokens } from '../../../shared/utils/format';
import { ChatState } from '../chat.state';
import { ContextPanel } from './context-panel';

const tok = (n: number) => fmtTokens(n).replace(/\.0(?=[kM]$)/, '');

/** "6%  56.7k / 1M" with both numbers, "7%" with only a percentage, "184k token" with only a count. */
export function contextTip(c: ContextUsage): string {
  const pct = c.percent !== null ? `${Math.round(c.percent)}%` : null;
  const used = c.used !== null ? tok(c.used) : null;
  if (pct && used && c.size !== null) return `${pct}  ${used} / ${tok(c.size)}`;
  return pct ?? (used ? `${used} token` : '');
}

/** How full the agent's context window is: a ring and "62% · 124k / 200k" (board `Chat`); opens the breakdown. */
@Component({
  selector: 'tg-context-chip',
  imports: [ContextPanel],
  template: `
@if (view(); as v) {
  <span class="ctx-wrap">
    <button class="ctx-chip" [class.open]="chat.menu() === 'context'" [attr.data-tone]="v.tone" [attr.aria-expanded]="chat.menu() === 'context'" aria-haspopup="dialog"
      [attr.aria-label]="v.tip" (click)="toggle()">
      <span class="ctx-ring" aria-hidden="true" [style.--ctx-pct]="v.pct + '%'"></span>
      <span class="mono">{{ v.label }}</span>
    </button>
    @if (chat.menu() === 'context') { <tg-context-panel /> }
  </span>
}
  `,
})
export class ContextChip {
  protected readonly chat = inject(ChatState);
  private readonly backend = inject(AgentBackend);
  protected readonly view = computed(() => {
    const c = this.chat.run()?.context;
    const tip = c ? contextTip(c) : '';
    return c && tip ? { tip, label: tip.replace('  ', ' · '), tone: contextTone(c.percent), pct: Math.min(100, Math.max(0, c.percent ?? 0)) } : null;
  });

  protected toggle(): void {
    const opening = this.chat.menu() !== 'context';
    this.chat.toggleMenu('context');
    const id = this.chat.run()?.id;
    if (opening && id) void this.backend.refreshContext(id).catch(() => {});
  }
}
