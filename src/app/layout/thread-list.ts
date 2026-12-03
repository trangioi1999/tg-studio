import { QuickSwitch } from './quick-switch';
import { NgTemplateOutlet } from '@angular/common';
import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { KEYS } from '../shared/utils/keys';
import { AGENT_META } from '../services/agents/agent-meta';
import { RunsService } from '../services/runs/runs.service';
import { THREAD_STATUS_LABEL, Thread, ThreadsService } from '../services/runs/threads.service';
import { QuickOpenService } from '../services/app/quick-open.service';
import { Screen, UiService, View } from '../services/app/ui.service';
import { WorkspaceService } from '../services/workspace.service';
import { AgentAvatar } from '../shared/ui/agent-avatar';
import { errorText } from '../shared/utils/errors';
import { t } from '../i18n/translate';
import { Run } from '../services/runs/run';

export interface Fleet { working: number; needs: number; idle: number }

/** What the sidebar's Tegi row counts: live top-level sessions (sub-agents and history excluded). */
export function fleetOf(runs: readonly Run[]): Fleet {
  const fleet: Fleet = { working: 0, needs: 0, idle: 0 };
  for (const r of runs) {
    if (r.restored || r.parent || r.id.includes('~')) continue;
    if (r.permissions.length) fleet.needs++;
    else if (r.status === 'running') fleet.working++;
    else if (r.status === 'idle') fleet.idle++;
  }
  return fleet;
}

/** Left column: new chat, search, the agent board, then projects and their conversations; Settings at the foot. */
/** Ctrl/⌘ + digit → view, in the order of the title bar switch. */
const VIEW_KEYS: Record<string, View> = { '1': 'chat', '2': 'code', '3': 'agents' };

@Component({
  selector: 'tg-thread-list',
  imports: [AgentAvatar, NgTemplateOutlet, QuickSwitch],
  template: `
    @if (ui.sidebarCollapsed()) {
      <div class="rail-nav" role="navigation" [attr.aria-label]="t('shell.sidebarCollapsed')">
        <button class="rail-btn" [disabled]="!workspace.folder()" [attr.aria-label]="t('shell.newChat')"
          [title]="workspace.folder() ? t('shell.newChatKey', { key: keys.newChat }) : t('shell.openFolderFirst')" (click)="startNew()">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        </button>
        <button class="rail-btn" [attr.aria-label]="t('shell.showThreads')" [title]="t('shell.projectsAndChatsKey', { key: keys.sidebar })" (click)="ui.toggleSidebar()">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg>
          @if (needsAll(); as n) { <span class="dot-badge" [attr.aria-label]="t('shell.needsYou', { n })">{{ n }}</span> }
        </button>
        <button class="rail-btn" [attr.aria-label]="t('shell.search')" [title]="t('shell.searchKey', { key: keys.search })" (click)="search()">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="icons.search"/></svg>
        </button>
        <button class="rail-btn" [class.active]="ui.screen() === 'usage'" [attr.aria-label]="t('shell.usage')" [title]="t('shell.usage')" (click)="toggleScreen('usage')">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="icons.usage"/></svg>
        </button>
        <span class="spacer"></span>
        <button class="rail-btn" [class.active]="ui.screen() === 'settings'" [attr.aria-label]="t('shell.settings')" [title]="t('shell.settings')" (click)="toggleScreen('settings')">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="icons.settings"/></svg>
        </button>
      </div>
    } @else {
    <div class="sb-top">
      <button class="tl-new" [disabled]="!workspace.folder()" [title]="workspace.folder() ? '' : t('shell.openFolderFirst')" (click)="startNew()">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        {{ t('shell.newChat') }}<span class="spacer"></span><span class="kbd">{{ keys.newChat }}</span>
      </button>
      <button class="sb-nav" (click)="search()">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="icons.search"/></svg>
        <span class="sb-nav-label">{{ t('shell.search') }}</span><span class="kbd">{{ keys.search }}</span>
      </button>
      <button class="sb-nav" [attr.aria-current]="ui.screen() === 'usage' ? 'page' : null" (click)="toggleScreen('usage')">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="icons.usage"/></svg>
        <span class="sb-nav-label">{{ t('shell.usage') }}</span>
      </button>
      <button class="sb-nav" [attr.aria-current]="ui.screen() === 'settings' ? 'page' : null" (click)="toggleScreen('settings')">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="icons.settings"/></svg>
        <span class="sb-nav-label">{{ t('shell.settings') }}</span>
      </button>
    </div>
    <ng-template #row let-th>
      @if (confirming() === th.id) {
        <div class="tl-confirm" role="group" [attr.aria-label]="t('shell.deleteNamed', { name: th.title })">
          <span class="grow">{{ confirmText(th) }}</span>
          <button class="btn ghost sm" (click)="confirming.set(null)">{{ t('common.cancel') }}</button>
          <button class="btn danger sm" [disabled]="removing()" (click)="remove(th)">{{ t('common.delete') }}</button>
        </div>
      } @else {
        <div class="tl-item">
            <button class="tl-thread" [class.active]="th.id === threads.selectedId() && ui.screen() === 'chat'" [title]="th.title + ' · ' + labelOf(th)" (click)="open(th)">
                <span class="tl-agents" aria-hidden="true">
                  @for (a of th.agents.slice(0, 3); track a) { <tg-agent-avatar [agent]="a" [size]="20" /> }
                </span>
                <span class="tl-title ellipsis">{{ th.title }}</span>
                <!-- The turn header owns the spinner; here a dot says the same without moving. -->
                @switch (th.status) {
                  @case ('running') { <span class="tl-dot" data-status="running" role="img" [attr.aria-label]="labelOf(th)"></span> }
                  @case ('needs_you') { <span class="tl-status"><span class="tl-dot" data-status="needs_you" aria-hidden="true"></span>{{ labelOf(th) }}</span> }
                  @default { <span class="pill" [attr.data-status]="th.status"><span class="pill-dot" aria-hidden="true"></span>{{ labelOf(th) }}</span> }
                }
              </button>
          <button class="tl-del" [attr.aria-label]="t('shell.deleteNamed', { name: th.title })"
            [disabled]="th.status === 'running' || th.status === 'needs_you'"
            [title]="th.status === 'running' || th.status === 'needs_you' ? t('shell.stopBeforeDelete') : t('shell.deleteChat')"
            (click)="ask(th)">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>
          </button>
        </div>
      }
      @if (failed()?.id === th.id) { <p class="error-text tl-err">{{ failed()!.message }}</p> }
    </ng-template>
    <nav class="tl-tree" [attr.aria-label]="t('shell.projectsAndChats')">
      <!-- On the welcome screen its big button opens a folder; a second one here would only repeat it. -->
      @if (workspace.folder() || threads.projects().length || ui.screen() !== 'chat') {
        <div class="tl-group-head">
          <span class="tl-group-name">{{ t('shell.projects') }}</span>
          <button class="tl-add" [attr.aria-label]="t('shell.openFolder')" [title]="t('shell.openFolderEllipsis')" (click)="workspace.pickFolder()">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6M9 13h6"/></svg>
          </button>
        </div>
      }
      @for (p of threads.projects(); track p.root) {
        <section class="tl-project">
          <div class="tl-project-head" [class.current]="p.root === workspace.folder()">
            <button class="tl-project-name" [attr.aria-expanded]="!hidden().has(p.root)" [title]="p.root" (click)="toggle(p.root)">
              <svg class="ic folder" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
              <span class="ellipsis">{{ p.name }}</span>
              @if (hidden().has(p.root) && waitingIn(p.threads); as n) { <span class="needs" [title]="t('shell.needsYou', { n })">{{ n }}</span> }
            </button>
            <button class="tl-add" [attr.aria-label]="t('shell.projectSettingsOf', { name: p.name })" [title]="t('shell.projectSettings')" (click)="ui.openProject(p.root); ui.closePeek()"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg></button>
            <button class="tl-add" [attr.aria-label]="t('shell.newChatIn', { name: p.name })" [title]="t('shell.newChatInProject')" (click)="startNew(p.root)"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
            @if (!p.threads.length && p.root !== workspace.folder()) {
              <button class="tl-add" [attr.aria-label]="t('shell.forgetNamed', { name: p.name })" [title]="t('shell.forget')" (click)="threads.forget(p.root)"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
            }
          </div>
          @if (!hidden().has(p.root)) {
            @for (th of p.threads; track th.id) {
              <ng-container *ngTemplateOutlet="row; context: { $implicit: th }" />
            } @empty {
              @if (p.root === workspace.folder() && !p.scopes.length) { <p class="dim tl-empty">{{ t('shell.noChats') }}</p> }
            }
            @for (g of p.scopes; track g.scope) {
              <div class="tl-scope mono ellipsis" [title]="g.scope">{{ g.scope }}/</div>
              @for (th of g.threads; track th.id) {
                <ng-container *ngTemplateOutlet="row; context: { $implicit: th }" />
              }
            }
          }
        </section>
      } @empty {
        <div class="tl-empty">
          <p class="dim">{{ t('shell.noProjects') }}</p>
        </div>
      }
    </nav>
    <div class="sb-foot">
      @if (fleet(); as f) {
        <button class="sb-fleet" type="button" aria-haspopup="dialog" (click)="ui.sessionsOpen.set(true)" [attr.aria-label]="fleetText(f) + ' · ' + t('sessions.open')">
          <span class="sb-fleet-head"><img src="mascot/tegi/head.webp" alt="" aria-hidden="true" /><span class="sb-fleet-dot" [attr.data-status]="f.needs ? 'wait' : f.working ? 'run' : 'idle'" aria-hidden="true"></span></span>
          <span class="sb-fleet-text">
            <span class="ellipsis">{{ f.needs ? t('shell.fleetBusyNeeds', { n: f.working, k: f.needs }) : t('shell.fleetBusy', { n: f.working }) }}</span>
            @if (f.idle) { <span class="dim ellipsis">{{ t('shell.fleetIdle', { n: f.idle }) }}</span> }
          </span>
        </button>
      }
      <tg-quick-switch />
    </div>
    }
  `,
})
export class ThreadList {
  protected readonly threads = inject(ThreadsService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly ui = inject(UiService);
  private readonly runs = inject(RunsService);
  private readonly quickOpen = inject(QuickOpenService);
  protected readonly meta = AGENT_META;
  protected readonly label = THREAD_STATUS_LABEL;
  protected readonly hidden = signal(new Set<string>());
  protected readonly keys = KEYS;
  protected readonly t = t;
  protected readonly icons = {
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5',
    usage: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    settings: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  };

  /** Ctrl/⌘+N starts a new conversation from anywhere; Ctrl/⌘+B folds the sidebar; Ctrl/⌘+1–3 switch Chat / Code / Agents; Ctrl/⌘+J shows or hides the right panel. */
  @HostListener('window:keydown', ['$event'])
  protected onKey(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    // The agent window is modal: no new conversation or sidebar change behind it.
    if (this.ui.agentWindow()) return;
    const key = e.key.toLowerCase();
    if (key === 'n') {
      e.preventDefault();
      if (this.workspace.folder()) void this.startNew();
    } else if (key === 'b') {
      e.preventDefault();
      this.ui.toggleSidebar();
    } else if (key === 'j') {
      e.preventDefault();
      if (this.ui.screen() === 'chat') this.ui.sideOpen.update((open) => !open);
    } else if (VIEW_KEYS[e.key]) {
      e.preventDefault();
      this.ui.setView(VIEW_KEYS[e.key]);
    }
  }
  /** The Tegi status row; hidden when nothing is open. */
  protected readonly fleet = computed(() => {
    const f = fleetOf(this.runs.runs());
    return f.working || f.needs || f.idle ? f : null;
  });
  protected fleetText(f: Fleet): string {
    const busy = f.needs ? t('shell.fleetBusyNeeds', { n: f.working, k: f.needs }) : t('shell.fleetBusy', { n: f.working });
    return f.idle ? `${busy} · ${t('shell.fleetIdle', { n: f.idle })}` : busy;
  }
  /** Conversations waiting on the user, across projects: the rail keeps them in sight. */
  protected readonly needsAll = computed(() => this.threads.projects().reduce((n, p) => n + this.waitingIn([...p.threads, ...p.scopes.flatMap((g) => g.threads)]), 0));

  protected waitingIn(list: Thread[]): number {
    return list.filter((t) => t.status === 'needs_you').length;
  }

  protected toggle(root: string): void {
    const next = new Set(this.hidden());
    if (!next.delete(root)) next.add(root);
    this.hidden.set(next);
  }

  /** Tìm kiếm: conversations and files, the same box as ⌘K. */
  protected search(): void {
    this.ui.closePeek();
    this.quickOpen.show('all');
  }

  protected toggleScreen(id: Screen): void {
    this.ui.screen.set(this.ui.screen() === id ? 'chat' : id);
    this.ui.closePeek();
  }

  protected async open(t: Thread): Promise<void> {
    this.ui.screen.set('chat');
    this.ui.closePeek();
    await this.threads.select(t);
  }

  /** The conversation waiting for the user to confirm its deletion. */
  protected readonly confirming = signal<string | null>(null);
  protected readonly removing = signal(false);
  protected readonly failed = signal<{ id: string; message: string } | null>(null);

  /** The row template's context is untyped, so the label goes through a typed method. */
  protected labelOf(t: Thread): string {
    return this.label[t.status];
  }

  /** Only a draft loses work; changes made in the folder itself stay there. */
  protected confirmText(th: Thread): string {
    const drafts = this.runs.runs().some((r) => r.thread === th.id && r.task && r.perm !== 'read' && r.place !== 'direct');
    return drafts ? t('shell.confirmDeleteDrafts') : t('shell.confirmDeleteKeep');
  }

  protected ask(t: Thread): void {
    this.failed.set(null);
    this.confirming.set(t.id);
  }

  protected async remove(t: Thread): Promise<void> {
    this.removing.set(true);
    try {
      await this.threads.remove(t.id);
    } catch (e) {
      this.failed.set({ id: t.id, message: errorText(e) });
    } finally {
      this.removing.set(false);
      this.confirming.set(null);
    }
  }

  protected async startNew(root?: string): Promise<void> {
    this.ui.screen.set('chat');
    this.ui.closePeek();
    // A new conversation has no changes yet: the previous one's code would only be in the way.
    this.ui.sideOpen.set(false);
    await this.threads.newChat(root);
  }
}
