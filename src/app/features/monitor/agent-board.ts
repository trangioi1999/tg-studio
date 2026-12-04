import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { PermissionOption, PermissionRequest } from '../../core/protocol';
import { RunsService } from '../../services/runs/runs.service';
import { UiService } from '../../services/app/ui.service';
import { AGENT_META } from '../../services/agents/agent-meta';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { Mascot } from '../../shared/ui/mascot';
import { Page } from '../../shared/ui/page';
import { fmtUsd } from '../../shared/utils/format';
import { boardCards, BoardCard, BoardColumn, columnOf, COLUMNS } from './board';
import { MissionControl } from './mission-control';
import { t, type I18nKey } from '../../i18n/translate';

/** Cards a Done or Failed column shows before "Show more". */
const LIMIT = 5;

@Component({
  selector: 'tg-agent-board',
  host: { class: 'center screen' },
  imports: [Page, AgentAvatar, Mascot, MissionControl],
  template: `
    <tg-page [title]="t('board.title')" [lead]="t('board.lead')">
      @if (projects().length > 1) {
        <div pageActions class="ab-projects" role="group" [attr.aria-label]="t('board.projectsAria')">
          <button type="button" class="btn" [attr.aria-pressed]="project() === null" (click)="project.set(null)">{{ t('board.allProjects') }}</button>
          @for (p of projects(); track p.root) {
            <button type="button" class="btn" [attr.aria-pressed]="project() === p.root" [title]="p.root" (click)="project.set(p.root)">{{ p.name }}</button>
          }
        </div>
      }
      <tg-mission-control />
      @if (!cards().length) {
        <div class="ab-empty"><tg-mascot pose="sleep" [size]="96" [lead]="true" /><p>{{ t('board.empty') }}</p></div>
      } @else {
        <div class="ab-cols">
          @for (col of columns(); track col.id) {
            <section class="ab-col" [attr.aria-label]="t(labels[col.id])">
              <h2 class="ab-col-head"><span class="ab-dot" [attr.data-col]="col.id" aria-hidden="true"></span>{{ t(labels[col.id]) }}<span class="ab-n">{{ col.cards.length }}</span></h2>
              @for (c of col.shown; track c.runId) {
                <article class="ab-card" [attr.data-col]="col.id">
                  <button type="button" class="ab-open" #opener (click)="ui.openAgentWindow(c.runId, opener)" [attr.aria-label]="t('board.openWindow', { title: c.title })">
                    <span class="ab-title"><tg-agent-avatar [agent]="c.agent" [size]="20" /><span class="ellipsis">{{ c.title }}</span></span>
                    <span class="ab-detail" [title]="c.detail">{{ c.detail }}</span>
                    @if (c.progress !== null) {
                      <span class="ab-bar" role="meter" [attr.aria-label]="t('board.progressAria')" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="c.progress"><i [style.width.%]="c.progress"></i></span>
                    }
                  </button>
                  @if (c.permission; as p) {
                    @if (p.toolCall.title) { <code class="ab-ask mono">{{ p.toolCall.title }}</code> }
                    <div class="ab-approval">
                      @if (option(p, true)) { <button class="btn primary sm" [disabled]="busy()[key(c)]" (click)="answer($event, c, true)">{{ t('board.allowOnce') }}</button> }
                      @if (option(p, false)) { <button class="btn sm" [disabled]="busy()[key(c)]" (click)="answer($event, c, false)">{{ t('board.deny') }}</button> }
                    </div>
                  }
                  @if (errors()[c.runId]; as error) { <p class="ab-error" role="alert">{{ error }}</p> }
                  <div class="ab-meta mono">
                    <span>{{ c.durationMs >= 1000 ? duration(c.durationMs) : '' }}</span>
                    <span>{{ usd(c.costUsd) }}</span>
                  </div>
                </article>
              }
              @if (col.cards.length > col.shown.length) {
                <button type="button" class="ab-more" (click)="expand(col.id)">{{ t('board.showMore', { n: col.cards.length - col.shown.length }) }}</button>
              } @else if (col.cards.length > LIMIT && expanded().has(col.id)) {
                <button type="button" class="ab-more" (click)="expand(col.id)">{{ t('board.showLess') }}</button>
              }
            </section>
          }
        </div>
      }
    </tg-page>
  `,
})
export class AgentBoard {
  protected readonly t = t;
  private readonly runs = inject(RunsService);
  protected readonly ui = inject(UiService);
  protected readonly meta = AGENT_META;
  protected readonly usd = fmtUsd;
  private readonly now = signal(Date.now());
  protected readonly cards = computed(() => boardCards(this.runs.runs(), this.runs.lastEvent(), this.now()));
  /** Board `Agents`: All projects, then one button per project with a card. */
  protected readonly project = signal<string | null>(null);
  protected readonly projects = computed(() => {
    const roots = [...new Set(this.cards().map((c) => c.project).filter(Boolean))];
    return roots.map((root) => ({ root, name: root.split(/[\\/]/).filter(Boolean).pop() ?? root }));
  });
  protected readonly labels: Record<BoardColumn, I18nKey> = { needs_you: 'board.needsYou', running: 'board.running', done: 'board.done', failed: 'board.failed' };
  protected readonly columns = computed(() => {
    const p = this.project();
    const cards = this.cards().filter((c) => p === null || c.project === p);
    const open = this.expanded();
    return COLUMNS.map((id) => {
      const all = cards.filter((c) => columnOf(c) === id);
      // Finished work piles up: its columns show the newest few until asked for the rest.
      const capped = (id === 'done' || id === 'failed') && !open.has(id);
      return { id, cards: all, shown: capped ? all.slice(0, LIMIT) : all };
    });
  });
  protected readonly LIMIT = LIMIT;
  protected readonly expanded = signal<ReadonlySet<BoardColumn>>(new Set());
  protected expand(id: BoardColumn): void {
    this.expanded.update((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  protected readonly busy = signal<Record<string, boolean>>({});
  protected readonly errors = signal<Record<string, string>>({});

  constructor() {
    // Also advance while idle: sleep and the 24-hour cutoff do not require a new event.
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  protected duration(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
  protected key(c: BoardCard): string { return JSON.stringify([c.runId, c.permission?.requestId]); }
  protected option(p: PermissionRequest, allow: boolean): PermissionOption | undefined {
    return allow ? p.options.find(o => o.kind === 'allow_once') :
      p.options.find(o => o.kind === 'reject_once') ?? p.options.find(o => o.kind === 'reject_always');
  }
  protected async answer(event: Event, c: BoardCard, allow: boolean): Promise<void> {
    event.stopPropagation();
    const key = this.key(c);
    const live = this.runs.runs().find(r => r.id === c.runId)?.permissions.find(p => p.requestId === c.permission?.requestId);
    if (!live || this.busy()[key]) return;
    const option = this.option(live, allow);
    if (!option) return;
    this.busy.update(b => ({ ...b, [key]: true }));
    this.errors.update(e => ({ ...e, [c.runId]: '' }));
    try {
      await this.runs.respondPermission(c.runId, live.requestId, option.optionId, false);
      // Keep disabled until the permission event removes it, even if the response resolves first.
    } catch {
      this.busy.update(b => ({ ...b, [key]: false }));
      this.errors.update(e => ({ ...e, [c.runId]: t('board.answerFailed') }));
    }
  }
}
