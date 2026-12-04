import { EmptyState } from '../../shared/ui/empty-state';
import { ChatBanners } from './banners';
import { ChatHeader } from './chat-header';
import { Component, DestroyRef, ElementRef, HostListener, Injector, afterNextRender, afterRenderEffect, computed, effect, inject, untracked, viewChild } from '@angular/core';
import { AGENT_META } from '../../services/agents/agent-meta';
import { isQuiet, turnStart } from '../../services/runs/run';
import { fmtDuration } from '../../shared/utils/format';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { UiService } from '../../services/app/ui.service';
import { WorkspaceService } from '../../services/workspace.service';
import { ThemeService } from '../../services/app/theme.service';
import { splitAttachments } from '../../shared/utils/attachments';
import { ChangesCard } from './conversation/changes-card';
import { ChatHome } from './home/chat-home';
import { ChatState } from './chat.state';
import { ChatTurn } from './conversation/chat-turn';
import { Composer } from './composer/composer';
import { HandoffCards } from './conversation/handoff-cards';
import { ContextAlert } from './dock/context-alert';
import { PendingMessage } from './conversation/pending-message';
import { PipelineStepper } from './conversation/pipeline-stepper';
import { PlanTab } from './plan/plan-tab';
import { ProposalCard } from './dock/proposal-card';
import { t } from '../../i18n/translate';

/**
 * The middle of the window: the selected conversation (its turns, plan and notes), what is
 * pinned above the composer (approvals, a plan to carry out, what the agent does now), and
 * the composer. The parts share one ChatState.
 */
@Component({
  selector: 'tg-agent-panel',
  imports: [AgentAvatar, ChangesCard, ChatBanners, ChatHeader, EmptyState, ChatHome, ChatTurn, Composer, ContextAlert, HandoffCards, PendingMessage, PipelineStepper, PlanTab, ProposalCard],
  providers: [ChatState],
  template: `
    @if (chat.menu()) { <div class="pop-backdrop" (click)="chat.menu.set(null)"></div> }
    <!-- The start screen names its folder itself; the row returns there only to show a bad path. -->
    @if (chat.run() || workspace.folderError()) { <tg-chat-header /> }
    <tg-chat-banners />

    @if (chat.run(); as r) {
      <div class="chat-scroll" #scroller (scroll)="measure()">
        <div class="chat-col">
          @switch (chat.tab()) {
            @case ('thread') {
              <tg-pipeline-stepper />
              @if (chat.otherApprovals().length) {
                <div class="chat-notice">
                  @for (o of chat.otherApprovals(); track o.id) {
                    <button class="pill-btn" (click)="chat.runs.selectedId.set(o.id)"><tg-agent-avatar [agent]="o.agent" [size]="16" /> {{ t('chat.otherWaiting', { agent: meta[o.agent].name }) }}</button>
                  }
                </div>
              }
              @for (tr of chat.threadRuns(); track tr.id) {
                <tg-chat-turn [run]="tr" />
              }
              @if (stopped(); as st) {
                <tg-empty-state pose="error" [title]="t('chat.stoppedTitle')" [desc]="st">
                  <button class="btn sm" (click)="ui.pinLog(r.id)">{{ t('chat.showLog') }}</button>
                </tg-empty-state>
              }
              @if (quiet()) {
                <div class="chat-notice" role="status">
                  <span>{{ t('chat.quiet') }}</span>
                  <button class="btn ghost sm" (click)="chat.runs.stop(r.id)">{{ t('common.stop') }}</button>
                </div>
              }
              <tg-changes-card [run]="r" />
              <tg-handoff-cards />
              <tg-pending-message />
            }
            @case ('plan') {
              <tg-plan-tab />
            }
          }
        </div>
      </div>
      <div class="chat-dock"><div class="dock-col">
        <!-- The approval, status and cat live inside the composer block; what sits outside is below. -->
        <tg-proposal-card />
        <tg-context-alert />
        <tg-composer />
      </div></div>
    } @else {
      <tg-chat-home />
    }
  `,
})
export class AgentPanel {
  protected readonly chat = inject(ChatState);
  protected readonly ui = inject(UiService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly meta = AGENT_META;
  protected readonly t = t;
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly remeasure = effect(() => {
    this.chat.run(); // new lines change the height
    this.scroller();
    queueMicrotask(() => this.measure());
  });
  /** Whether the chat was at its end before the last change: then it stays there as lines come. */
  private stick = true;
  private shown: string | null = null;
  /**
   * Opening a conversation (or a tab of it), or sending, shows its newest messages; new lines
   * keep the view at the end unless the user scrolled up to read.
   */
  private readonly follow = afterRenderEffect(() => {
    const r = this.chat.run();
    const key = r ? `${r.id}:${this.chat.tab()}:${this.chat.pending()?.at ?? ''}` : null;
    const el = this.scroller()?.nativeElement;
    if (!el || !r) return;
    untracked(() => {
      const opened = key !== this.shown;
      this.shown = key;
      if (opened || this.stick) {
        el.scrollTop = el.scrollHeight;
        this.stick = true;
      }
    });
  });
  private readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  /** The send that already flew, so a re-run of the effect does not fly it again. */
  private flownAt = 0;
  private ghost: HTMLElement | null = null;
  private readonly flyOnSend = effect(() => {
    const p = this.chat.pending();
    if (!p || p.at === this.flownAt) return;
    this.flownAt = p.at;
    untracked(() => this.fly(splitAttachments(p.text).text));
  });
  constructor() {
    inject(DestroyRef).onDestroy(() => this.ghost?.remove());
  }
  /** Board `States`, "Agent stopped": the open run ended with an error (a stop the user asked for is not one). */
  protected readonly stopped = computed(() => {
    const r = this.chat.run();
    if (!r || r.status !== 'failed') return null;
    const agent = AGENT_META[r.agent].name.replace(/ (Code|CLI)$/, '');
    const secs = fmtDuration((r.endedAt ?? this.chat.runs.now()) - turnStart(r));
    return r.exitCode != null ? t('chat.stoppedCode', { agent, code: r.exitCode, secs }) : t('chat.stoppedError', { agent, secs });
  });
  protected readonly quiet = computed(() => {
    const r = this.chat.run();
    return !!r && isQuiet(r, this.chat.runs.lastEvent()[r.id], this.chat.runs.now());
  });

  /**
   * The words just sent lift out of the box and land as the user's bubble (480 ms, a little
   * spring). With motion off or reduced, nothing flies and the bubble is there at once.
   */
  private fly(text: string): void {
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const box = this.chat.box;
    if (this.theme.motion() !== 'full' || reduced || !box || !text.trim()) return;
    const from = box.getBoundingClientRect();
    afterNextRender({
      write: () => {
        // The pending bubble, or (once the agent took the message) the newest bubble with these words.
        const host = this.host.nativeElement;
        const find = () => host.querySelector<HTMLElement>('tg-pending-message .msg-user')
          ?? Array.from(host.querySelectorAll<HTMLElement>('.msg-user')).reverse().find((b) => b.textContent?.trim() === text.trim());
        let bubble = find();
        if (!bubble) return;
        this.ghost?.remove();
        const ghost = (this.ghost = document.createElement('div'));
        ghost.className = 'cx-ghost';
        ghost.setAttribute('aria-hidden', 'true');
        ghost.textContent = text;
        ghost.style.left = `${from.left}px`;
        ghost.style.top = `${from.top}px`;
        document.body.appendChild(ghost);
        bubble.classList.add('cx-landing');
        const to = bubble.getBoundingClientRect();
        // The chat scrolls to the new bubble after this frame: aim inside what is visible.
        const view = this.scroller()?.nativeElement.getBoundingClientRect();
        const top = view ? Math.min(to.top, view.bottom - ghost.offsetHeight - 8) : to.top;
        let landed = false;
        const follow = () => {
          if (landed) return;
          // The pending bubble gives way to the run's own: keep hiding whichever one is there.
          const now = find();
          if (now && now !== bubble) {
            bubble!.classList.remove('cx-landing');
            now.classList.add('cx-landing');
            bubble = now;
          }
          requestAnimationFrame(follow);
        };
        requestAnimationFrame(() => {
          ghost.style.transform = `translate(${to.right - ghost.offsetWidth - from.left}px, ${top - from.top}px)`;
          follow();
        });
        setTimeout(() => {
          landed = true;
          ghost.remove();
          if (this.ghost === ghost) this.ghost = null;
          bubble!.classList.remove('cx-landing');
        }, 480);
      },
    }, { injector: this.injector });
  }

  protected measure(): void {
    const el = this.scroller()?.nativeElement;
    const bottom = !el || el.scrollHeight - el.clientHeight - el.scrollTop < 24;
    this.chat.atBottom.set(bottom);
    this.stick = bottom;
  }

  /** Ctrl/⌘+Shift+M opens the agent and model picker; Esc closes a menu, or stops the agent. */
  @HostListener('window:keydown', ['$event'])
  protected onKey(e: KeyboardEvent): void {
    // Already handled (the agent window closed on this Esc): do not also stop the agent.
    if (e.defaultPrevented) return;
    const chat = this.chat;
    // While the agent window is open, Esc closes it (wherever the focus is), it does not stop the agent.
    if (this.ui.agentWindow()) {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        this.ui.closeAgentWindow();
      }
      return;
    }
    // Hidden behind the Code view: Esc must not stop an agent nobody is looking at.
    if (this.ui.view() === 'code') return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      chat.toggleMenu('agent');
    } else if (e.key === 'Escape' && chat.menu()) {
      chat.menu.set(null);
    } else if (e.key === 'Escape' && chat.run()?.status === 'running' && !(e.target as HTMLElement | null)?.closest('input, .repo-edit')) {
      // Esc stops the agent, as the status line says.
      e.preventDefault();
      void chat.runs.stop(chat.run()!.id);
    }
  }
}
