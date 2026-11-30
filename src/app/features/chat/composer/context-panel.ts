import { Component, computed, inject } from '@angular/core';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { ContextCategory } from '../../../core/protocol';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { canCompact, CATEGORY_COLORS, categoryName } from '../../../shared/utils/context';
import { fmtTokens } from '../../../shared/utils/format';
import { limitView } from '../../../services/usage/limits';
import { ChatState } from '../chat.state';
import { I18nKey, t } from '../../../i18n/translate';

interface Row { name: string; tokens: string; share: string; color: string; kind: ContextCategory['kind']; pct: number }

const pctText = (n: number) => n.toFixed(1) + '%';

/** The plan windows worth judging a long run against, in this order. */
const LIMIT_NAMES: Record<string, I18nKey> = { five_hour: 'chat.ctx.limit.five_hour', seven_day: 'chat.ctx.limit.seven_day', monthly: 'chat.ctx.limit.monthly' };
const WEEKDAYS: I18nKey[] = ['chat.weekday0', 'chat.weekday1', 'chat.weekday2', 'chat.weekday3', 'chat.weekday4', 'chat.weekday5', 'chat.weekday6'];
const pad = (n: number) => String(n).padStart(2, '0');

/** "Đặt lại sau 2 giờ 14 phút" within a day, "Đặt lại thứ Ba, 09:00" further out. */
export function resetText(at: number, now: number): string {
  const left = at - now;
  if (left <= 0) return t('chat.ctx.resetDone');
  if (left < 86_400_000) {
    const minutes = Math.max(1, Math.ceil(left / 60_000));
    const h = Math.floor(minutes / 60);
    const time = [h ? t('chat.ctx.hours', { n: h }) : '', minutes % 60 || !h ? t('chat.ctx.minutes', { n: minutes % 60 }) : ''].filter(Boolean).join(' ');
    return t('chat.ctx.resetIn', { time });
  }
  const d = new Date(at);
  return t('chat.ctx.resetAt', { day: t(WEEKDAYS[d.getDay()]), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` });
}
const tok = (n: number) => fmtTokens(n).replace(/\.0(?=[kM]$)/, '');

/** The floating breakdown of the context window above the composer. */
@Component({
  selector: 'tg-context-panel',
  imports: [AgentAvatar],
  template: `
@if (chat.run(); as r) {
  @if (r.context; as c) {
    <section class="ctx-panel" role="dialog" [attr.aria-label]="t('chat.ctx.of', { agent: meta[r.agent].name })">
      <header class="ctx-head">
        <tg-agent-avatar [agent]="r.agent" [size]="18" />
        <strong>Context</strong>
        <span class="dim">· {{ meta[r.agent].name }}@if (r.model) { · {{ r.model }} }</span>
        <span class="spacer"></span>
        <button class="chip-btn icon-only" [attr.aria-label]="t('common.close')" (click)="chat.menu.set(null)"><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
      </header>
      @if (c.percent !== null) {
        <div class="ctx-big">
          <span class="ctx-pct">{{ round(c.percent) }}%</span>
          <span class="dim">{{ t('chat.ctx.used') }}</span>
          <span class="spacer"></span>
          @if (c.used !== null && c.size !== null) { <span class="mono ctx-count">{{ tok(c.used) }} / {{ tok(c.size) }}</span> }
        </div>
      }
      @if (rows().length) {
        <div class="ctx-bar" aria-hidden="true">
          @for (x of rows(); track $index) {
            @if (x.kind !== 'free') { <span [class.buffer]="x.kind === 'buffer'" [style.width.%]="x.pct" [style.background]="x.kind === 'buffer' ? null : x.color"></span> }
          }
        </div>
        <ul class="ctx-rows">
          @for (x of rows(); track $index) {
            <li class="ctx-row"><span class="ctx-sw" aria-hidden="true" [style.background]="x.color"></span><span class="ctx-name">{{ x.name }}</span><span class="mono dim">{{ x.tokens }}</span><span class="mono dim ctx-share">{{ x.share }}</span></li>
          }
        </ul>
        @if (c.memoryFiles?.length) {
          <details class="ctx-more"><summary>{{ t('chat.ctx.memory') }} · {{ c.memoryFiles!.length }}</summary>
            <div class="mono ctx-list">@for (f of c.memoryFiles!; track f.path) { <div><span class="ctx-name">{{ f.path }}</span><span>{{ tok(f.tokens) }}</span></div> }</div>
          </details>
        }
        @if (c.mcpTools?.length) {
          <details class="ctx-more"><summary>{{ t('chat.ctx.mcpTools') }} · {{ mcpCount() }}</summary>
            <div class="mono ctx-list">@for (m of c.mcpTools!; track m.server) { <div><span class="ctx-name">{{ m.server }} · {{ t('chat.ctx.tools', { n: m.count }) }}</span><span>{{ tok(m.tokens) }}</span></div> }</div>
          </details>
        }
      } @else {
        <p class="dim ctx-note">{{ r.agent === 'kiro' ? t('chat.ctx.kiroOnly') : t('chat.ctx.totalOnly', { agent: meta[r.agent].name }) }}</p>
      }
      @if (limits().length) {
        <div class="ctx-limits">
          @for (l of limits(); track l.id) {
            <div class="ctx-limit" [attr.data-level]="l.level">
              <div class="ctx-limit-head"><span>{{ l.name }}</span><span class="mono">{{ l.percent }}%</span></div>
              <div class="ctx-limit-bar" role="meter" [attr.aria-label]="l.name" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="l.width"><i [style.width.%]="l.width"></i></div>
              @if (l.reset) { <div class="dim ctx-limit-reset">{{ l.reset }}</div> }
            </div>
          }
        </div>
      }
      <footer class="ctx-foot">
        <span class="dim">{{ t('chat.ctx.updated') }}@if (c.autoCompactAt) { · {{ t('chat.ctx.autoAt', { at: autoCompactText(c.autoCompactAt, c.size) }) }} }</span>
        <span class="spacer"></span>
        @if (compactable() && r.status === 'idle') { <button class="btn ghost sm" (click)="compact(r.id)">{{ t('chat.ctx.compactNow') }}</button> }
      </footer>
    </section>
  }
}
  `,
})
export class ContextPanel {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected readonly meta = AGENT_META;
  protected readonly tok = tok;
  protected readonly round = Math.round;

  /** `autoCompactAt` is a token count: show it as a share of the window when the size is known. */
  protected autoCompactText(at: number, size: number | null): string {
    return size ? `${Math.round((at / size) * 100)}%` : t('chat.ctx.tokens', { n: tok(at) });
  }

  protected readonly rows = computed<Row[]>(() => {
    const c = this.chat.run()?.context;
    const cats = c?.categories ?? [];
    const total = c?.size || cats.reduce((n, x) => n + x.tokens, 0);
    if (!cats.length || !total) return [];
    let i = 0;
    return cats.map((x) => {
      const used = !x.kind || x.kind === 'used' || x.kind === 'deferred';
      return { name: categoryName(x), tokens: tok(x.tokens), share: pctText((x.tokens / total) * 100), kind: x.kind, pct: (x.tokens / total) * 100,
        color: used ? CATEGORY_COLORS[i++ % CATEGORY_COLORS.length] : x.kind === 'free' ? 'var(--line)' : 'var(--line-strong)' };
    });
  });
  /** The selected agent's plan limits, from the same numbers as Cài đặt › Sử dụng; none, no block. */
  protected readonly limits = computed(() => {
    const r = this.chat.run();
    const windows = (r && this.chat.runs.limits()[r.agent]?.windows) || [];
    const now = this.chat.runs.now();
    return Object.keys(LIMIT_NAMES).flatMap((id) => {
      const w = windows.find((x) => x.id === id);
      if (!w) return [];
      const v = limitView(w, now);
      return [{ id, name: t(LIMIT_NAMES[id]), percent: v.percent, width: Math.min(100, Math.max(0, v.percent)), level: v.level, reset: w.resetsAt ? resetText(w.resetsAt, now) : null }];
    });
  });
  protected readonly mcpCount = computed(() => (this.chat.run()?.context?.mcpTools ?? []).reduce((n, m) => n + m.count, 0));
  protected readonly compactable = computed(() => {
    const r = this.chat.run();
    if (!r) return false;
    const list = this.chat.agents.commandsFor(r.agent, r.cwd);
    return canCompact(r.agent, Array.isArray(list) ? list : []);
  });

  protected compact(id: string): void {
    this.chat.menu.set(null);
    void this.chat.compact(id);
  }
}
