import { Component, inject } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { IntegrationsState } from '../integrations.state';
import { I18nKey, t } from '../../../i18n/translate';
import { AgentId } from '../../../core/protocol';

const LEADS: Partial<Record<AgentId, I18nKey>> = {
  claude: 'connections.leadClaude',
  codex: 'connections.leadCodex',
  kiro: 'connections.leadKiro',
};

/**
 * The Skill tab: one sub-tab per agent (the skills it reports, grouped by where they come
 * from, and library skills it does not have yet), and one for the SKILL.md library.
 */
@Component({
  selector: 'tg-skill-library',
  imports: [AgentAvatar],
  template: `
<section id="conn-skills" role="tabpanel" aria-labelledby="conn-skills-tab">
  <div class="sk-tabs" role="tablist" [attr.aria-label]="t('connections.skillTabs')">
    @for (a of conn.skillAgents(); track a) {
      <button
        class="sk-tab"
        role="tab"
        type="button"
        [attr.aria-selected]="conn.activeSkillTab() === a"
        (click)="conn.skillTab.set(a)"
      >
        <tg-agent-avatar [agent]="a" [size]="16" />{{ conn.meta[a].name }}
        @if (conn.loading(a)) {
          <span class="spin" [attr.aria-label]="t('connections.reading')"></span>
        } @else {
          <span class="pg-count">{{ conn.seenCount(a) }}</span>
        }
      </button>
    }
    <span class="sk-gap"></span>
    <button
      class="sk-tab"
      role="tab"
      type="button"
      [attr.aria-selected]="conn.activeSkillTab() === 'library'"
      (click)="conn.skillTab.set('library')"
    >
      <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 5v16"/></svg>{{ t('connections.filterLibrary') }}
      <span class="pg-count">{{ conn.skills().length }}</span>
    </button>
  </div>

  @if (conn.activeSkillTab(); as tab) {
    @if (tab === 'library') {
      <p class="sk-lead dim">{{ t('connections.libraryLead') }}</p>
      <div class="pg-card">
        @for (k of conn.skills(); track k.name) {
          <div class="sk-row">
            <div>
              <strong class="mono">{{ k.name }}</strong>
              <p class="dim">{{ k.description }}</p>
            </div>
            <div class="sk-act">
              @for (a of conn.installedIn(k.name); track a) {
                <tg-agent-avatar [agent]="a" [size]="16" [attr.title]="t('connections.installedFor', { agent: conn.meta[a].name })" />
              }
              @if (conn.confirming() === 'skill:' + k.name) {
                <div class="conn-confirm" role="group" [attr.aria-label]="t('connections.deleteSkillName', { name: k.name })">
                  <span>{{ t('connections.deleteSkillQ') }}</span
                  ><button class="btn sm" (click)="conn.confirming.set(null)">{{ t('common.cancel') }}</button
                  ><button class="btn sm conn-danger" [disabled]="conn.busy()" (click)="conn.removeSkill(k)">{{ t('common.delete') }}</button>
                </div>
              } @else {
                <button class="btn sm" (click)="conn.editSkill(k.content)">{{ t('connections.edit') }}</button
                ><button class="btn sm" (click)="conn.confirming.set('skill:' + k.name)">{{ t('common.delete') }}</button>
              }
            </div>
          </div>
        } @empty {
          <p class="conn-empty dim">{{ t('connections.libraryEmpty') }}</p>
        }
      </div>
    } @else {
      <div class="sk-lead">
        <span class="dim">{{ lead(tab) }}</span>
        <span class="dim">{{
          conn.folderName() ? t('connections.projectSkills', { name: conn.folderName()! }) : t('connections.openFolder')
        }}</span>
      </div>
      @if (conn.loading(tab)) {
        <p class="conn-empty dim"><span class="spin"></span> {{ t('connections.reading') }}</p>
      } @else {
        @for (g of conn.skillGroups(); track g.id) {
          <div class="sk-group">
            <div class="sk-gh"><b>{{ g.title }}</b>@if (g.path) {<span class="mono">{{ g.path }}</span>}</div>
            <div class="pg-card">
              @for (row of g.rows; track row.key) {
                <div class="sk-row">
                  <div>
                    <strong class="mono">{{ row.name }}</strong>
                    <p class="dim">{{ row.description }}</p>
                  </div>
                  <div class="sk-act">
                    @if (row.library; as k) {
                      @if (row.target?.state === 'different') {
                        <button class="btn sm conn-update" [title]="row.target!.path" [disabled]="conn.busy()" (click)="conn.install(k, row.target!, tab)">
                          {{ t('connections.updateFromLibrary') }}
                        </button>
                      } @else {
                        <span class="tag ok"><span class="pill-dot" aria-hidden="true"></span>{{ t('connections.fromLibrary') }}</span>
                      }
                    } @else if (row.scope) {
                      <button class="btn sm" [disabled]="conn.busy()" (click)="conn.importSkill(tab, row)">{{ t('connections.toLibrary') }}</button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>
        } @empty {
          <p class="conn-empty dim">{{ t('connections.agentNoSkills', { agent: conn.meta[tab].name }) }}</p>
        }
        @if (conn.notListed().length) {
          <div class="sk-group">
            <div class="sk-gh"><b>{{ t('connections.notListed', { agent: conn.meta[tab].name }) }}</b></div>
            <div class="pg-card">
              @for (item of conn.notListed(); track item.skill.name) {
                <div class="sk-row">
                  <div>
                    <strong class="mono">{{ item.skill.name }}</strong>
                    <p class="dim">{{ item.skill.description }}</p>
                  </div>
                  <div class="sk-act">
                    @for (target of item.targets; track target.scope) {
                      @if (target.state === 'same') {
                        <span class="tag ok" [title]="target.path"
                          ><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>{{ t(target.scope === 'project' ? 'connections.inProject' : 'connections.forMe') }}</span
                        >
                      } @else {
                        <button
                          class="btn sm"
                          [class.conn-update]="target.state === 'different'"
                          [title]="target.path"
                          [disabled]="conn.busy()"
                          (click)="conn.install(item.skill, target, tab)"
                        >
                          {{ t(target.state === 'different'
                            ? (target.scope === 'project' ? 'connections.updateProject' : 'connections.updateMine')
                            : (target.scope === 'project' ? 'connections.installProject' : 'connections.installMine')) }}
                        </button>
                      }
                    } @empty {
                      <span class="dim">{{ t('connections.noTargets') }}</span>
                    }
                  </div>
                </div>
              }
            </div>
          </div>
        }
      }
    }
  }
</section>
  `,
})
export class SkillLibrary {
  protected readonly t = t;
  protected readonly conn = inject(IntegrationsState);

  protected lead(agent: AgentId): string {
    const key = LEADS[agent];
    return key ? t(key) : '';
  }
}
