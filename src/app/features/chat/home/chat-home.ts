import { Component, computed, inject, signal } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { Mascot, MascotPose } from '../../../shared/ui/mascot';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { AccountLimits, AgentId, DetectedAgent } from '../../../core/protocol';
import { limitView } from '../../../services/usage/limits';
import { fmtNumber } from '../../../shared/utils/format';
import { copyText } from '../../../shared/utils/clipboard';
import { Composer } from '../composer/composer';
import { PendingMessage } from '../conversation/pending-message';
import { ChatState } from '../chat.state';
import { UiService } from '../../../services/app/ui.service';
import { I18nKey, t } from '../../../i18n/translate';

/** Sent to the agent as is. */
const FIX_PROMPT = 'Chạy test của dự án và sửa các test đang hỏng. Đừng sửa hay bỏ qua test chỉ để qua.'; // i18n: agent

export interface HomeCard { id: AgentId; name: string; sub: string; title: string; on: boolean; usable: boolean; tone: 'ok' | 'warn' | 'hit' | 'off' }

const SHORT: Record<string, I18nKey> = { five_hour: 'chat.home.win.five_hour', seven_day: 'chat.home.win.seven_day', monthly: 'chat.home.win.monthly' };

/** Board `NewChat`: "Opus · 62% of 5h", "334 / 2,000 credits", "Not installed". */
export function homeCards(agents: DetectedAgent[], limits: Partial<Record<AgentId, AccountLimits>>, now: number, model: (a: AgentId) => string | null, picked: AgentId | ''): HomeCard[] {
  return agents.map((a) => {
    const name = AGENT_META[a.id].name.replace(/ (Code|CLI)$/, '');
    if (!a.path) return { id: a.id, name, sub: t('chat.home.notInstalled'), title: AGENT_META[a.id].install, on: false, usable: false, tone: 'off' };
    if (a.auth === 'none') return { id: a.id, name, sub: t('chat.home.needsLogin'), title: AGENT_META[a.id].login, on: picked === a.id, usable: true, tone: 'warn' };
    const w = limits[a.id]?.windows.find((x) => SHORT[x.id] || (typeof x.used === 'number' && typeof x.limit === 'number'));
    let limit = '';
    let tone: HomeCard['tone'] = 'ok';
    if (w) {
      const v = limitView(w, now);
      limit = v.credits
        ? t('chat.home.credits', { used: fmtNumber(Math.round(v.credits.used)), limit: fmtNumber(v.credits.limit) })
        : t('chat.home.limitOf', { pct: v.percent, name: SHORT[w.id] ? t(SHORT[w.id]) : v.name });
      tone = v.percent >= 80 ? 'hit' : v.percent >= 60 ? 'warn' : 'ok';
    }
    const sub = [model(a.id), limit].filter(Boolean).join(' · ') || t('chat.home.agentReady');
    return { id: a.id, name, sub, title: sub, on: picked === a.id, usable: true, tone };
  });
}

/** The start screen: open a folder, then ask; the agents found on this machine. */
@Component({
  selector: 'tg-chat-home',
  imports: [AgentAvatar, Composer, Mascot, PendingMessage],
  template: `
<div class="chat-scroll home">
  <div class="home-col">
    @if (!chat.workspace.folder()) {
      <header class="home-head">
        <button class="home-mascot" type="button" [title]="t('chat.home.hello')" (click)="pose.set('wave')"><tg-mascot [pose]="homePose()" [size]="112" [lead]="true" (waved)="pose.set('idle')" /></button>
        <h1>{{ t('chat.home.title') }}</h1>
        <p class="dim">{{ t('chat.home.lede') }}</p>
        <button class="btn primary lg" (click)="chat.workspace.pickFolder()">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          {{ t('chat.home.openFolder') }}
        </button>
      </header>
    } @else if (chat.pending()) {
      <div class="pending-col"><tg-pending-message /></div>
      <tg-composer />
    } @else {
      <header class="home-head nc-head">
        <button class="home-mascot" type="button" [title]="t('chat.home.hello')" (click)="pose.set('wave')"><tg-mascot [pose]="homePose()" [size]="124" [lead]="true" (waved)="pose.set('idle')" /></button>
        <span class="nc-eyebrow">{{ eyebrow() }}</span>
        <h1>{{ t('chat.home.ask') }}</h1>
        <p class="dim">{{ t('chat.home.askLede') }}</p>
      </header>
      <tg-composer />
      <div class="nc-agents" role="group" [attr.aria-label]="t('chat.home.agents')">
        @for (a of cards(); track a.id) {
          <button type="button" class="nc-agent" [class.on]="a.on" [attr.aria-pressed]="a.on" [title]="a.title" (click)="pickCard(a.id, a.usable)">
            <tg-agent-avatar [agent]="a.id" [size]="28" />
            <span class="nc-agent-text"><b>{{ a.name }}</b><span [attr.data-tone]="a.tone">{{ a.sub }}</span></span>
          </button>
        }
      </div>
      <section class="nc-start" [attr.aria-label]="t('chat.home.startFrom')">
        <span class="nc-lbl">{{ t('chat.home.startFrom') }}</span>
        <div class="nc-starters">
          <button type="button" class="nc-starter" (click)="start('ask')"><b>{{ t('chat.home.sAsk') }}</b><span>{{ t('chat.home.sAskDesc') }}</span></button>
          <button type="button" class="nc-starter" (click)="start('fix')"><b>{{ t('chat.home.sFix') }}</b><span>{{ t('chat.home.sFixDesc') }}</span></button>
          <button type="button" class="nc-starter" (click)="start('pipeline')"><b>{{ t('chat.home.sPipe', { steps: pipeName() }) }}</b><span>{{ t('chat.home.sPipeDesc', { n: chat.steps().length }) }}</span></button>
        </div>
      </section>
    }
    @if (showList()) {
    <section class="home-agents" [attr.aria-label]="t('chat.home.agents')">
      @for (a of shown(); track a.id) {
        <div class="home-agent">
          <tg-agent-avatar [agent]="a.id" [size]="20" />
          <span>{{ a.name }}</span>
          @if (a.version) { <span class="dim mono ellipsis">{{ a.version }}</span> }
          <span class="spacer"></span>
          @if (!a.path) {
            <span class="dim">{{ t('chat.home.notInstalled') }}</span>
            <button class="btn ghost sm" [title]="meta[a.id].install" (click)="copy(meta[a.id].install)">{{ t('chat.home.copyInstall') }}</button>
          } @else if (a.auth === 'none') {
            <span class="pill" data-status="needs_you">{{ t('chat.home.needsLogin') }}</span>
          } @else {
            <span class="dim">{{ t('chat.home.agentReady') }}</span>
          }
        </div>
      }
    </section>
    }
  </div>
</div>
  `,
})
export class ChatHome {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected readonly meta = AGENT_META;
  protected readonly ui = inject(UiService);
  /** Waves hello when the screen opens (and when clicked), then stands by. */
  protected readonly pose = signal<MascotPose>('wave');
  /** Hello first; then the face says how the folder stands (no Git yet → thinking). */
  protected readonly homePose = computed<MascotPose>(() => {
    if (this.pose() === 'wave') return 'wave';
    const git = this.chat.workspace.project()?.git;
    return this.chat.workspace.folder() && git && git !== 'ready' ? 'thinking' : 'idle';
  });
  /** The welcome screen lists every agent under the button; in a project the cards say it. */
  protected readonly shown = computed(() => this.chat.agents.agents());
  protected readonly showList = computed(() => !this.chat.workspace.folder());
  /** "tg-studio · main · clean": the folder, its branch and whether it has uncommitted work. */
  protected readonly eyebrow = computed(() => {
    const p = this.chat.workspace.project();
    const parts = [this.projectName()];
    if (p?.git === 'ready') {
      parts.push(p.branch ?? t('chat.home.detached'));
      parts.push(p.uncommitted ? t('chat.home.uncommitted', { n: p.uncommitted }) : t('chat.home.clean'));
    } else if (p?.git === 'no_commits') parts.push(t('chat.home.noCommitsShort'));
    else if (p) parts.push(t('chat.home.noRepoShort'));
    return parts.join(' · ');
  });
  /** One card per agent: model and how much of its plan is used; the composer's agent is lit. */
  protected readonly cards = computed(() =>
    homeCards(this.chat.agents.agents(), this.chat.runs.limits(), this.chat.runs.now(), (a) => this.chat.agents.modelLabel(a),
      this.chat.team() === 'single' ? this.chat.agent() : ''),
  );
  protected readonly pipeName = computed(() => this.chat.steps().map((s) => s.name.toLowerCase()).join(' → '));

  protected pickCard(id: AgentId, usable: boolean): void {
    if (!usable) {
      this.ui.openSettings('agents');
      return;
    }
    this.chat.pickAgent(id);
    this.focus();
  }

  /** Start from: Ask only, a fix-the-tests task, or the pipeline. */
  protected start(kind: 'ask' | 'fix' | 'pipeline'): void {
    if (kind === 'ask') this.chat.setPerm('read');
    else if (kind === 'fix') {
      this.chat.mode.set('task');
      this.chat.prompt.set(FIX_PROMPT);
    } else this.chat.setTeam('pipeline');
    this.focus();
  }

  private focus(): void {
    queueMicrotask(() => document.getElementById('prompt')?.focus());
  }
  protected readonly projectName = computed(() => this.chat.workspace.project()?.name ?? this.chat.workspace.folder().split(/[\\/]/).filter(Boolean).at(-1) ?? '');

  protected async copy(text: string): Promise<void> {
    await copyText(text); // if it fails, the command is still in the tooltip
  }
}
