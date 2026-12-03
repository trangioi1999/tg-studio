import { Component, computed, inject, signal } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { Mascot, MascotPose } from '../../../shared/ui/mascot';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { copyText } from '../../../shared/utils/clipboard';
import { Composer } from '../composer/composer';
import { PendingMessage } from '../conversation/pending-message';
import { ChatState } from '../chat.state';
import { UiService } from '../../../services/app/ui.service';
import { t } from '../../../i18n/translate';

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
      <header class="home-head">
        <button class="home-mascot" type="button" [title]="t('chat.home.hello')" (click)="pose.set('wave')"><tg-mascot [pose]="homePose()" [size]="112" [lead]="true" (waved)="pose.set('idle')" /></button>
        <h1>{{ projectName() }}</h1>
        <p class="home-repo dim">
          @switch (chat.workspace.project()?.git) {
            @case ('ready') { <span class="status-dot" data-status="ok" aria-hidden="true"></span>{{ t('chat.home.repoReady', { branch: chat.workspace.project()!.branch ?? t('chat.home.detached') }) }} }
            @case ('no_commits') { <span class="status-dot" data-status="warn" aria-hidden="true"></span>{{ t('chat.home.noCommits') }} }
            @default { <span class="status-dot" data-status="warn" aria-hidden="true"></span>{{ t('chat.home.noRepo') }} }
          }
        </p>
      </header>
      <tg-composer />
      <div class="suggest">
        @for (s of suggestions; track s.label) {
          <button class="pill-btn" (click)="chat.prompt.set(t(s.prompt))">{{ t(s.label) }}</button>
        }
      </div>
    }
    <!-- In a project the composer's agent picker already says which agents work: list only those that need something. -->
    @if (chat.workspace.folder() && !chat.pending() && !attention().length && ready().length) {
      <p class="dim home-agents-line">{{ t('chat.home.ready', { n: ready().length }) }}<span aria-hidden="true">·</span><button class="link" (click)="ui.openSettings('agents')">{{ t('chat.home.inSettings') }}</button></p>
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
  protected readonly suggestions = [
    { label: 'chat.home.explain', prompt: 'chat.home.explainPrompt' },
    { label: 'chat.home.bugs', prompt: 'chat.home.bugsPrompt' },
    { label: 'chat.home.tests', prompt: 'chat.home.testsPrompt' },
  ] as const;
  protected readonly ui = inject(UiService);
  /** Waves hello when the screen opens (and when clicked), then stands by. */
  protected readonly pose = signal<MascotPose>('wave');
  /** Hello first; then the face says how the folder stands (no Git yet → thinking). */
  protected readonly homePose = computed<MascotPose>(() => {
    if (this.pose() === 'wave') return 'wave';
    const git = this.chat.workspace.project()?.git;
    return this.chat.workspace.folder() && git && git !== 'ready' ? 'thinking' : 'idle';
  });
  protected readonly ready = computed(() => this.chat.agents.agents().filter((a) => a.path && a.auth !== 'none'));
  /** Installed but not logged in; with nothing installed, every agent and how to install it. */
  protected readonly attention = computed(() => {
    const all = this.chat.agents.agents();
    return all.some((a) => a.path) ? all.filter((a) => a.path && a.auth === 'none') : all;
  });
  /** The welcome screen shows them all, under the button; a project only those that need something. */
  protected readonly shown = computed(() => (this.chat.workspace.folder() ? this.attention() : this.chat.agents.agents()));
  protected readonly showList = computed(() => !this.chat.pending() && !(this.chat.workspace.folder() && !this.attention().length && this.ready().length));
  protected readonly projectName = computed(() => this.chat.workspace.project()?.name ?? this.chat.workspace.folder().split(/[\\/]/).filter(Boolean).at(-1) ?? '');

  protected async copy(text: string): Promise<void> {
    await copyText(text); // if it fails, the command is still in the tooltip
  }
}
