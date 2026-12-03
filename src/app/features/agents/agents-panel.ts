import { Component, computed, OnInit, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { DetectedAgent, ProxySettings } from '../../core/protocol';
import { AgentsService } from '../../services/agents/agents.service';
import { ACCOUNT_AGENTS, AccountsService, accountKey } from '../../services/agents/accounts.service';
import { AGENT_META } from '../../services/agents/agent-meta';
import { ChatDefaultsService, DefaultPerm } from '../../services/app/chat-defaults.service';
import { I18nService, type LangPref } from '../../services/app/i18n.service';
import { ThemeService } from '../../services/app/theme.service';
import { UiService } from '../../services/app/ui.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { copyText } from '../../shared/utils/clipboard';
import { t, type I18nKey } from '../../i18n/translate';
import { Place } from '../../core/protocol';

type Status = 'ready' | 'login' | 'install';

/**
 * Cài đặt › Agent (board `Settings`): on the left the CLIs found on this machine and the
 * defaults of a new conversation; on the right the accounts, network and appearance at a glance.
 */
@Component({
  selector: 'tg-agents-panel',
  imports: [AgentAvatar],
  template: `
    <div class="ag-grid">
      <div class="ag-col">
        <span class="st-lbl">{{ t('settings.agentsInstalled') }}</span>
        <div class="st-box">
          @for (a of agents.agents(); track a.id) {
            <div class="st-row lead ag-agent">
              <tg-agent-avatar class="ag-logo" [agent]="a.id" [size]="32" />
              <div class="st-row-text"><h4><b>{{ a.name }}</b></h4><span class="st-where" [title]="a.path ?? ''">{{ detail(a) }}</span></div>
              @switch (status(a)) {
                @case ('ready') { <span class="st-status ok">{{ t('settings.agentReady') }}</span> }
                @case ('login') { <button type="button" class="st-status wait" [title]="meta[a.id].login" (click)="copy(meta[a.id].login)">{{ t('settings.agentNeedsLoginPill') }}</button> }
                @default { <button type="button" class="st-status wait" [title]="meta[a.id].install" (click)="copy(meta[a.id].install)">{{ t('settings.agentInstall') }}</button> }
              }
            </div>
          } @empty {
            <div class="st-empty"><p>{{ agents.checking() ? t('settings.agentsDetectingList') : t('settings.agentsNotDetected') }}</p></div>
          }
        </div>

        <span class="st-lbl ag-gap">{{ t('settings.defaultsTitle') }}</span>
        <div class="st-box">
          <div class="st-row">
            <div class="st-row-text"><h4>{{ t('settings.defaultsPerm') }}</h4></div>
            <div class="st-seg" role="group" [attr.aria-label]="t('settings.defaultsPerm')">
              @for (p of perms; track p.id) {
                <button type="button" [attr.aria-pressed]="defaults.value().perm === p.id" (click)="defaults.patch({ perm: p.id })">{{ t(p.label) }}</button>
              }
            </div>
          </div>
          <div class="st-row">
            <div class="st-row-text"><h4>{{ t('settings.defaultsPlace') }}</h4></div>
            <div class="st-seg" role="group" [attr.aria-label]="t('settings.defaultsPlace')">
              @for (p of places; track p.id) {
                <button type="button" [attr.aria-pressed]="defaults.value().place === p.id" (click)="defaults.patch({ place: p.id })">{{ t(p.label) }}</button>
              }
            </div>
          </div>
          <div class="st-row">
            <div class="st-row-text"><h4>{{ t('settings.defaultsWarm') }}</h4><p>{{ t('settings.defaultsWarmLead') }}</p></div>
            <button type="button" class="st-switch" role="switch" [attr.aria-checked]="defaults.value().warm" [attr.aria-label]="t('settings.defaultsWarm')" (click)="defaults.patch({ warm: !defaults.value().warm })"></button>
          </div>
        </div>
      </div>

      <div class="ag-col">
        <span class="st-lbl">{{ t('settings.tab.accounts') }}</span>
        <div class="st-box">
          @for (row of accountRows(); track row.key) {
            <div class="st-row lead">
              <span class="ag-dot" [class.on]="row.signedIn" aria-hidden="true"></span>
              <div class="st-row-text"><h4><b>{{ row.name }}</b></h4><p>{{ row.sub }}</p></div>
              @if (row.inUse) { <span class="ag-tag">{{ t('settings.inUse') }}</span> }
            </div>
          }
          <div class="ag-foot">
            <button class="btn" type="button" (click)="ui.openSettings('accounts')">{{ t('settings.addAccount') }}</button>
            <button class="btn ag-push" type="button" (click)="ui.openSettings('accounts')">{{ t('settings.manageAccounts') }}</button>
          </div>
        </div>

        <span class="st-lbl ag-gap">{{ t('settings.tab.network') }}</span>
        <button type="button" class="st-box ag-link" (click)="ui.openSettings('network')">
          <span class="st-row-text"><h4><b>{{ networkTitle() }}</b></h4><span class="mono ag-sub">{{ networkSub() }}</span></span>
          <span class="ag-edit">{{ t('settings.edit') }}</span>
        </button>

        <span class="st-lbl ag-gap">{{ t('settings.appearance') }}</span>
        <div class="st-box ag-look">
          <div class="ag-themes" role="group" [attr.aria-label]="t('settings.mode')">
            @for (m of modes; track m.id) {
              <button type="button" class="ag-theme" [attr.data-mode]="m.id" [attr.aria-pressed]="theme.mode() === m.id" (click)="theme.mode.set(m.id)">
                <span class="ag-theme-pic" aria-hidden="true"><span></span></span><span class="ag-theme-name">{{ t(m.label) }}</span>
              </button>
            }
          </div>
          <label class="ag-lang">
            <span>{{ t('settings.langTitle') }}</span>
            <select class="btn" [value]="i18n.pref()" (change)="i18n.pref.set($any($event.target).value)">
              @for (l of langs; track l.id) { <option [value]="l.id" [selected]="i18n.pref() === l.id">{{ t(l.label) }}</option> }
            </select>
          </label>
        </div>
      </div>
    </div>
  `,
})
export class AgentsPanel implements OnInit {
  protected readonly t = t;
  protected readonly agents = inject(AgentsService);
  protected readonly accounts = inject(AccountsService);
  protected readonly defaults = inject(ChatDefaultsService);
  protected readonly theme = inject(ThemeService);
  protected readonly i18n = inject(I18nService);
  protected readonly ui = inject(UiService);
  private readonly backend = inject(AgentBackend);
  protected readonly meta = AGENT_META;
  protected readonly accountAgents = ACCOUNT_AGENTS;
  protected readonly proxy = signal<ProxySettings | null>(null);
  protected readonly perms: { id: DefaultPerm; label: I18nKey }[] = [
    { id: 'ask', label: 'chat.perm.ask' }, { id: 'auto', label: 'chat.perm.auto' }, { id: 'read', label: 'chat.perm.read' },
  ];
  protected readonly places: { id: Place; label: I18nKey }[] = [
    { id: 'direct', label: 'settings.placeDirect' }, { id: 'draft', label: 'settings.placeDraft' },
  ];
  protected readonly modes = [{ id: 'light', label: 'settings.modeLight' }, { id: 'dark', label: 'settings.modeDark' }, { id: 'system', label: 'settings.modeSystem' }] as const;
  protected readonly langs: { id: LangPref; label: I18nKey }[] = [
    { id: 'system', label: 'settings.langSystem' }, { id: 'vi', label: 'settings.langVi' }, { id: 'en', label: 'settings.langEn' },
  ];

  protected readonly networkTitle = computed(() => {
    const mode = this.proxy()?.mode ?? 'off';
    return `${t('settings.tab.network')} · ${t(mode === 'off' ? 'quick.direct' : mode === 'system' ? 'network.system' : 'network.manual')}`;
  });
  protected readonly networkSub = computed(() => {
    const p = this.proxy();
    if (!p || p.mode === 'off' || !p.agents.length) return t('settings.networkDirect');
    const via = p.mode === 'manual' ? p.url : t('network.system');
    return t('settings.networkVia', { agents: p.agents.map((a) => AGENT_META[a].name).join(', '), via });
  });

  ngOnInit() {
    if (!this.agents.agents().length && !this.agents.loading()) void this.agents.refresh();
    void this.accounts.ready().then(() => { for (const agent of ACCOUNT_AGENTS) for (const a of this.accounts.of(agent)) void this.accounts.refreshInfo(agent, a.id); });
    this.backend.getProxy().then((p) => this.proxy.set(p), () => {});
  }

  protected status(a: DetectedAgent): Status {
    if (!a.path) return 'install';
    return a.auth === 'none' ? 'login' : 'ready';
  }

  /** "2.3.1 · ~/.local/bin/claude · native", as on the board. */
  protected detail(a: DetectedAgent): string {
    if (!a.path) return t('settings.agentNotFound', { binary: a.binary });
    const version = a.version ?? t('settings.agentUnknownVersion');
    if (!a.headless) return `${version} · ${t('settings.agentEditOnlyAcp')}`;
    return `${version} · ${a.path} · ${a.id === 'claude' ? 'native' : 'ACP'}`;
  }

  /** Every account of the agents that can have several, the one in use marked. */
  protected readonly accountRows = computed(() => ACCOUNT_AGENTS.flatMap((agent) => this.accounts.of(agent).map((acc) => {
    const info = this.accounts.info()[accountKey(agent, acc.id)];
    const sub = !info ? t('quick.defaultSub')
      : info.loggedIn ? [t('quick.signedIn'), info.plan ?? info.email].filter(Boolean).join(' · ') : t('quick.signedOut');
    return { key: `${agent}:${acc.id}`, name: `${AGENT_META[agent].name} · ${acc.name}`, sub, signedIn: !!info?.loggedIn, inUse: this.accounts.active(agent) === acc.id };
  })));

  protected async copy(text: string): Promise<void> {
    await copyText(text); // if it fails, the command is on screen
  }
}
