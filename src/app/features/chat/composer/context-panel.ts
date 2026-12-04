import { Component, computed, inject, signal } from '@angular/core';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { ContextCategory, ContextUsage } from '../../../core/protocol';
import { AccountsService } from '../../../services/agents/accounts.service';
import { UiService } from '../../../services/app/ui.service';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { canCompact, CATEGORY_COLORS, categoryName } from '../../../shared/utils/context';
import { agoText, fmtTokens } from '../../../shared/utils/format';
import { limitView } from '../../../services/usage/limits';
import { ChatState } from '../chat.state';
import { I18nKey, t } from '../../../i18n/translate';

export interface CtxRow {
  id: string; name: string; tokens: number; kind: 'used' | 'since' | 'buffer' | 'free' | 'deferred';
  color: string; pct: number | null; part: 'memory' | 'mcp' | null;
}

/**
 * The rows of the breakdown, in Claude Code's order: what is in use, what the last turn added,
 * the auto-compact buffer, free space, then the deferred tools (listed, not loaded, so no share).
 * Agents that report only a total get one "in use" row; agents that report nothing get none.
 */
export function contextRows(c: ContextUsage | null | undefined): CtxRow[] {
  if (!c) return [];
  let cats: ContextCategory[] = c.categories?.length ? c.categories.map((x) => ({ ...x }))
    : c.used !== null && c.size ? [{ id: 'in_use', name: '', tokens: c.used, kind: 'used' }, { id: 'free_space', name: '', tokens: Math.max(0, c.size - c.used), kind: 'free' }]
    : [];
  if (!cats.length) return [];
  const kindOf = (x: ContextCategory) => x.kind ?? 'used';
  const total = c.size || cats.filter((x) => kindOf(x) !== 'deferred').reduce((n, x) => n + x.tokens, 0);
  if (!total) return [];
  // "Since last update" is carved out of the messages (or the single total), never counted twice.
  let since = 0;
  const host = cats.find((x) => x.id === 'messages') ?? cats.find((x) => x.id === 'in_use');
  if (c.since && host) { since = Math.min(c.since, host.tokens); host.tokens -= since; }
  let i = 0;
  const row = (x: ContextCategory): CtxRow => {
    const kind = kindOf(x);
    const part = x.id === 'mcp_tools' && c.mcpTools?.length ? 'mcp' : x.id === 'memory_files' && c.memoryFiles?.length ? 'memory' : null;
    return { id: x.id ?? x.name, name: x.id === 'in_use' ? t('chat.ctx.inUse') : categoryName(x), tokens: x.tokens, kind, part,
      pct: kind === 'deferred' ? null : (x.tokens / total) * 100,
      color: kind === 'used' ? CATEGORY_COLORS[i++ % CATEGORY_COLORS.length] : kind === 'free' ? 'var(--line)' : 'var(--line-strong)' };
  };
  const used = cats.filter((x) => kindOf(x) === 'used').map(row);
  const sinceRow: CtxRow[] = since ? [{ id: 'since', name: t('chat.ctx.since'), tokens: since, kind: 'since', part: null, pct: (since / total) * 100, color: 'var(--ctx-since)' }] : [];
  const pick = (k: string) => cats.filter((x) => kindOf(x) === k).map(row);
  return [...used, ...sinceRow, ...pick('buffer'), ...pick('free'), ...pick('deferred')];
}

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
        <strong>{{ meta[r.agent].name }}</strong>
        @if (r.model) { <span class="dim mono ctx-model">{{ r.model }}</span> }
        <span class="spacer"></span>
        <button class="chip-btn icon-only" [attr.aria-label]="t('common.close')" (click)="chat.menu.set(null)"><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
      </header>
      <div class="ctx-sec">
        <div class="ctx-label">{{ t('chat.ctx.env') }}</div>
        <div class="ctx-env">
          <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.75 3.75 0 0 1 17.5 18z"/></svg>
          <span class="ctx-name">{{ accounts.label(r.agent, r.account) }}</span>
          <button class="chip-btn icon-only" [attr.aria-label]="t('chat.ctx.accounts')" [title]="t('chat.ctx.accounts')" (click)="openAccounts()"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg></button>
        </div>
        <div class="ctx-env">
          <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/></svg>
          <span class="ctx-name">{{ project() }}</span>
        </div>
        @if (branch(); as b) {
          <div class="ctx-env">
            <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9"/></svg>
            <span class="ctx-name mono">{{ b }}</span>
          </div>
        }
      </div>
      <div class="ctx-sec">
        <div class="ctx-label">{{ t('chat.ctx.title') }}</div>
        @if (c.percent !== null || c.used !== null) {
          <div class="ctx-big">
            @if (c.percent !== null) { <strong>{{ t('chat.ctx.usedPct', { n: round(c.percent) }) }}</strong> } @else { <strong>{{ t('chat.ctx.tokens', { n: tok(c.used!) }) }}</strong> }
            <span class="spacer"></span>
            @if (c.used !== null && c.size !== null) { <span class="mono dim">{{ tok(c.used) }} / {{ tok(c.size) }}</span> }
          </div>
        }
        @if (rows().length) {
          <div class="ctx-bar" aria-hidden="true">
            @for (x of rows(); track x.id) {
              @if (x.kind !== 'free' && x.kind !== 'deferred' && x.pct) { <span [class.buffer]="x.kind === 'buffer'" [style.width.%]="x.pct" [style.background]="x.kind === 'buffer' ? null : x.color"></span> }
            }
          </div>
          <ul class="ctx-rows">
            @for (x of rows(); track x.id) {
              <li class="ctx-row" [attr.data-kind]="x.kind">
                <span class="ctx-sw" aria-hidden="true" [style.background]="x.color"></span>
                @if (x.part; as part) { <button class="ctx-name ctx-link" (click)="openPart.set(part)">{{ x.name }}</button> } @else { <span class="ctx-name">{{ x.name }}</span> }
                <span class="mono ctx-tok">{{ tok(x.tokens) }}</span>
                <span class="mono dim ctx-share">{{ x.pct === null ? '—' : pctText(x.pct) }}</span>
              </li>
            }
          </ul>
          @if (c.mcpTools?.length) {
            <details class="ctx-more" [open]="openPart() === 'mcp'" (toggle)="toggled('mcp', $event)">
              <summary><span class="ctx-name">{{ t('chat.ctx.mcpTools') }}</span><span class="mono dim">{{ mcpCount() }}</span></summary>
              <div class="mono ctx-list">@for (m of c.mcpTools!; track m.server) { <div><span class="ctx-name">{{ m.server }} · {{ t('chat.ctx.tools', { n: m.count }) }}</span><span>{{ tok(m.tokens) }}</span></div> }</div>
            </details>
          }
          @if (c.memoryFiles?.length) {
            <details class="ctx-more" [open]="openPart() === 'memory'" (toggle)="toggled('memory', $event)">
              <summary><span class="ctx-name">{{ t('chat.ctx.memory') }}</span><span class="mono dim">{{ c.memoryFiles!.length }}</span></summary>
              <div class="mono ctx-list">@for (f of c.memoryFiles!; track f.path) { <div><span class="ctx-name">{{ f.path }}</span><span>{{ tok(f.tokens) }}</span></div> }</div>
            </details>
          }
        } @else {
          <p class="dim ctx-note">{{ r.agent === 'kiro' ? t('chat.ctx.kiroOnly') : t('chat.ctx.totalOnly', { agent: meta[r.agent].name }) }}</p>
        }
        @if (c.compactedAt) { <div class="dim ctx-compacted">{{ t('chat.ctx.compacted', { ago: ago(c.compactedAt) }) }}</div> }
      </div>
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

  protected readonly pctText = pctText;
  protected readonly accounts = inject(AccountsService);
  private readonly ui = inject(UiService);
  /** Which list below the rows is open; a row's name opens its list. */
  protected readonly openPart = signal<'memory' | 'mcp' | null>(null);
  protected readonly rows = computed(() => contextRows(this.chat.run()?.context));
  protected readonly project = computed(() => {
    const r = this.chat.run();
    const root = this.chat.workspace.repo()?.name ?? r?.project ?? r?.cwd ?? '';
    return root.split(/[\\/]/).filter(Boolean).pop() ?? root;
  });
  protected readonly branch = computed(() => this.chat.workspace.repo()?.branch ?? null);

  protected ago(at: number): string {
    return agoText(at, this.chat.runs.now());
  }

  protected toggled(part: 'memory' | 'mcp', e: Event): void {
    const open = (e.target as HTMLDetailsElement).open;
    if (open) this.openPart.set(part);
    else if (this.openPart() === part) this.openPart.set(null);
  }

  protected openAccounts(): void {
    this.chat.menu.set(null);
    this.ui.openSettings('accounts');
  }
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
