import { Component, computed, inject } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { ChatState } from '../chat.state';
import { t, tryT } from '../../../i18n/translate';

/** Who works: one agent and its model and effort, several agents to compare, or pipeline steps. */
@Component({
  selector: 'tg-agent-menu',
  imports: [AgentAvatar],
  host: { class: 'pop-anchor' },
  template: `
      <button class="cx-chip" [class.open]="chat.menu() === 'agent'" aria-haspopup="true" [attr.aria-expanded]="chat.menu() === 'agent'" [attr.aria-label]="tip()" (click)="chat.toggleMenu('agent')">
        @switch (chat.team()) {
          @case ('parallel') { @if (chat.picked()[0]; as a) { <tg-agent-avatar [agent]="a" [size]="15" /> } }
          @case ('pipeline') { @if (chat.steps()[0]; as s) { <tg-agent-avatar [agent]="s.agent" [size]="15" /> } }
          @default {
            @if (chat.agent(); as a) { <tg-agent-avatar [agent]="a" [size]="15" /> }
            @else { <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg> }
          }
        }
        <span class="ellipsis">{{ label() }}</span>
        <svg class="ic cx-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      @if (chat.menu() === 'agent') {
        <div class="pop agent-pop" role="dialog" [attr.aria-label]="t('chat.agent.menu')" (keydown.escape)="chat.menu.set(null)">
          <div class="pop-col agents-col" role="listbox" [attr.aria-label]="t('chat.agent.list')">
            <span class="pop-title">{{ t('chat.agent.agentLabel') }}</span>
            @for (a of chat.agents.agents(); track a.id) {
              <button role="option" class="opt" [class.on]="chat.team() === 'single' && chat.agent() === a.id" [attr.aria-selected]="chat.team() === 'single' && chat.agent() === a.id"
                [disabled]="!chat.usable(a.id)" (click)="chat.pickAgent(a.id)">
                <tg-agent-avatar [agent]="a.id" [size]="20" /><span class="ellipsis grow">{{ a.name }}</span>
                @if (!a.path) { <span class="dim">{{ t('chat.agent.notInstalled') }}</span> } @else { <span class="dim">›</span> }
              </button>
            }
            <hr />
            <button class="opt" [class.on]="chat.team() === 'parallel'" (click)="chat.setTeam('parallel')">
              <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/><path d="M13 7h4a2 2 0 0 1 2 2v2M11 17H7a2 2 0 0 1-2-2v-2"/></svg>
              <span class="grow">{{ t('chat.agent.parallel') }}</span>
            </button>
            <button class="opt" [class.on]="chat.team() === 'pipeline'" (click)="chat.setTeam('pipeline')">
              <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h4M15 6h4M5 18h14M9 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M12 9v6"/></svg>
              <span class="grow">{{ t('chat.agent.pipeline') }}</span>
            </button>
          </div>
          <div class="pop-col detail-col">
            @switch (chat.team()) {
              @case ('parallel') {
                <p class="pop-note">{{ t('chat.agent.parallelNote') }}</p>
                @for (a of chat.choices(); track a.id) {
                  <label class="opt" [class.on]="chat.picked().includes(a.id)">
                    <input type="checkbox" [checked]="chat.picked().includes(a.id)" (change)="chat.toggle(a.id)" />
                    <tg-agent-avatar [agent]="a.id" [size]="20" /><span class="grow">{{ a.name }}</span>
                    <span class="dim">{{ chat.agents.modelLabel(a.id) ?? t('chat.agent.defaultModel') }}</span>
                  </label>
                }
              }
              @case ('pipeline') {
                <p class="pop-note">{{ t('chat.agent.pipelineNote') }}</p>
              }
              @default {
                @if (chat.agent(); as a) {
                  @if (chat.accountAgents.includes(a)) {
                    <div class="cx-accounts">
                      <div class="pop-title">{{ t('chat.agent.accountsOf', { agent: meta[a].name }) }}</div>
                      @for (acc of chat.accounts.of(a); track acc.id) {
                        <button class="opt" [class.on]="chat.accounts.active(a) === acc.id" (click)="chat.pickAccount(a, acc.id)">
                          <span class="ac-ini sm" [class.gw]="acc.kind === 'gateway'" aria-hidden="true">{{ acc.id === 'default' ? '·' : acc.name.trim().charAt(0).toUpperCase() }}</span>
                          <span class="grow ellipsis"><span class="ac-opt-name">{{ acc.name }}</span> <span class="dim">{{ chat.accountNote(acc) }}</span></span>
                          @if (chat.accounts.active(a) === acc.id) { <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> }
                        </button>
                      }
                      <button class="opt" (click)="chat.openAccounts()"><span class="grow dim">{{ t('chat.agent.manageAccounts') }}</span></button>
                    </div>
                  }
                  <div class="pop-title">{{ chat.gateway(a) ? t('chat.agent.modelVia', { name: chat.gateway(a)!.name }) : t('chat.agent.modelOf', { agent: meta[a].name }) }}</div>
                  @switch (chat.optionsState(a)) {
                    @case ('loading') { <span class="mo-skels" role="status" [attr.aria-label]="t('chat.agent.asking', { agent: meta[a].name })"><span class="mo-skel"></span><span class="mo-skel"></span><span class="mo-skel"></span></span> }
                    @case ('error') {
                      <p class="pop-note">{{ t('chat.agent.modelsFailed') }} <button class="link" (click)="chat.retryOptions(a)">{{ t('common.retry') }}</button></p>
                      @if (chat.agents.optionsError()[a]; as why) { <pre class="pop-error mono">{{ why }}</pre> }
                    }
                    @case ('none') { <p class="pop-note">{{ t('chat.agent.noModels', { agent: meta[a].name }) }}</p> }
                    @default {
                      @if (chat.gateway(a)) {
                        @for (g of chat.gatewayGroups(a); track g.route) {
                          <div class="cx-route" [attr.data-route]="g.route">{{ routeLabel(g.route) }}</div>
                          @for (m of g.models; track m.id) {
                            <button class="opt" [class.on]="chat.currentModel(a) === m.id" (click)="chat.agents.setPref(a, { model: m.id, effort: null })">
                              <span class="grow mono ellipsis">{{ m.id }}</span>
                              @if (chat.currentModel(a) === m.id) { <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> }
                            </button>
                          }
                        }
                      } @else {
                      @for (o of chat.modelOptions(a); track o.value) {
                        <button class="opt" [class.on]="chat.currentModel(a) === o.value" (click)="chat.agents.setPref(a, { model: o.value, effort: null })">
                          <span class="grow">{{ o.name }}</span>
                          @if (o.description) { <span class="dim ellipsis">{{ o.description }}</span> }
                          @if (chat.currentModel(a) === o.value) { <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg> }
                        </button>
                      }
                      @if (chat.effortOptions(a).length) {
                        <hr />
                        <div class="effort-row">
                          <span class="pop-title">{{ t('chat.agent.effort') }}</span>
                          <div class="segbar" role="group" [attr.aria-label]="t('chat.agent.effort')">
                            @for (o of chat.effortOptions(a); track o.value) {
                              <button [class.on]="chat.currentEffort(a) === o.value" [attr.aria-pressed]="chat.currentEffort(a) === o.value" (click)="chat.agents.setPref(a, { effort: o.value })">{{ chat.effortLabel(o) }}</button>
                            }
                          </div>
                        </div>
                      }
                      }
                    }
                  }
                }
              }
            }
          </div>
        </div>
      }
  `,
})
export class AgentMenu {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected readonly meta = AGENT_META;
  protected routeLabel(route: string): string { return tryT(`accounts.route.${route}`) ?? route; }
  /** "Claude Code, Opus 5.5": the tooltip and the label of the icon. */
  protected readonly tip = computed(() => {
    const chat = this.chat;
    switch (chat.team()) {
      case 'parallel': return t('chat.agent.tipParallel', { n: chat.picked().length });
      case 'pipeline': return t('chat.agent.tipPipeline');
    }
    const a = chat.agent();
    if (!a) return t('chat.agent.none');
    const model = chat.agents.modelLabel(a);
    return model ? `${AGENT_META[a].name}, ${model}` : AGENT_META[a].name;
  });

  /** The chip's text (board `Chat`): "Claude · Opus 4.5", "3 agents · compare", "In steps · 2". */
  protected readonly label = computed(() => {
    const chat = this.chat;
    switch (chat.team()) {
      case 'parallel': return t('chat.agent.tipParallel', { n: chat.picked().length });
      case 'pipeline': return `${t('chat.agent.tipPipeline')} · ${chat.steps().length}`;
    }
    const a = chat.agent();
    if (!a) return t('chat.agent.none');
    const name = AGENT_META[a].name.replace(/ (Code|CLI)$/, '');
    const model = chat.agents.modelLabel(a);
    return model ? `${name} · ${model}` : name;
  });
}
