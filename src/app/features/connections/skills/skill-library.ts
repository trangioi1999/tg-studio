import { Component, computed, inject } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { IntegrationsState } from '../integrations.state';
import { t } from '../../../i18n/translate';
import { AgentId } from '../../../core/protocol';
import { AGENT_META } from '../../../services/agents/agent-meta';

const shortName = (a: AgentId) => AGENT_META[a].name.replace(/ (Code|CLI)$/, '');

/**
 * The Skills tab (board `Skills`): one chip per agent with the skills it reports, grouped by where
 * they come from, as cards. Kept from the app (not on the board): a Library chip for the SKILL.md
 * library, install/update/"Add to library" buttons on the cards, the library skills an agent lacks.
 */
@Component({
  selector: 'tg-skill-library',
  imports: [AgentAvatar],
  template: `
<section id="conn-skills" class="cn-skills" role="tabpanel" aria-labelledby="conn-skills-tab">
  <div class="cn-chips">
    @for (a of conn.skillAgents(); track a) {
      <button type="button" class="cn-chip" [attr.aria-pressed]="conn.activeSkillTab() === a" (click)="conn.skillTab.set(a)">
        <tg-agent-avatar [agent]="a" [size]="16" />{{ short(a) }}
        @if (conn.loading(a)) {
          <span class="spin" [attr.aria-label]="t('connections.reading')"></span>
        } @else {
          <span class="cn-count">{{ conn.seenCount(a) }}</span>
        }
      </button>
    }
    <button type="button" class="cn-chip" [attr.aria-pressed]="conn.activeSkillTab() === 'library'" (click)="conn.skillTab.set('library')">
      <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 5v16"/></svg>{{ t('connections.library') }}
      <span class="cn-count">{{ conn.skills().length }}</span>
    </button>
    <button type="button" class="icon-btn cn-rescan" [attr.aria-label]="t('connections.rescan')" [title]="t('connections.rescan')" (click)="conn.rescan()">
      <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5"/></svg>
    </button>
    <label class="cn-filter">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input type="search" [placeholder]="t('connections.filterSkills')" [attr.aria-label]="t('connections.filterSkills')" [value]="conn.skillFilter()" (input)="conn.skillFilter.set($any($event.target).value)" />
    </label>
  </div>

  @if (conn.activeSkillTab(); as tab) {
    @if (tab === 'library') {
      <div class="cn-group">
        <div class="cn-gh"><span class="st-lbl">{{ t('connections.library') }}</span></div>
        <div class="cn-grid">
          @for (k of library(); track k.name) {
            <div class="cn-skill">
              <span class="cn-skill-head"><b class="mono">/{{ k.name }}</b>
                @for (a of conn.installedIn(k.name); track a) {
                  <tg-agent-avatar [agent]="a" [size]="14" [attr.title]="t('connections.installedFor', { agent: conn.meta[a].name })" />
                }
              </span>
              <span class="cn-desc">{{ k.description }}</span>
              @if (conn.confirming() === 'skill:' + k.name) {
                <div class="conn-confirm" role="group" [attr.aria-label]="t('connections.deleteSkillName', { name: k.name })">
                  <span>{{ t('connections.deleteSkillQ') }}</span
                  ><button type="button" class="btn sm" (click)="conn.confirming.set(null)">{{ t('common.cancel') }}</button
                  ><button type="button" class="btn sm conn-danger" [disabled]="conn.busy()" (click)="conn.removeSkill(k)">{{ t('common.delete') }}</button>
                </div>
              } @else {
                <span class="cn-skill-act">
                  <button type="button" class="btn sm" (click)="conn.editSkill(k.content)">{{ t('connections.edit') }}</button
                  ><button type="button" class="btn sm" (click)="conn.confirming.set('skill:' + k.name)">{{ t('common.delete') }}</button>
                </span>
              }
            </div>
          }
        </div>
        @if (!library().length) {
          <p class="cn-empty">{{ conn.skills().length ? t('connections.noMatch', { q: conn.skillFilter() }) : t('connections.libraryEmpty') }}</p>
        }
      </div>
    } @else if (conn.loading(tab)) {
      <span class="mo-skels" role="status" [attr.aria-label]="t('connections.reading')"><span class="mo-skel"></span><span class="mo-skel"></span><span class="mo-skel"></span></span>
    } @else {
      @for (g of groups(); track g.id) {
        <div class="cn-group">
          <div class="cn-gh"><span class="st-lbl">{{ g.title }}</span>@if (g.path) {<span class="mono">{{ g.path }}</span>}</div>
          <div class="cn-grid">
            @for (row of g.rows; track row.key) {
              <div class="cn-skill">
                <span class="cn-skill-head"><b class="mono">{{ marker(tab) }}{{ row.name }}</b>@if (tag(g.id)) {<span class="cn-tag">{{ tag(g.id) }}</span>}</span>
                <span class="cn-desc">{{ row.description }}</span>
                @if (row.library; as k) {
                  <span class="cn-skill-act">
                    @if (row.target?.state === 'different') {
                      <button type="button" class="btn sm conn-update" [title]="row.target!.path" [disabled]="conn.busy()" (click)="conn.install(k, row.target!, tab)">{{ t('connections.updateFromLibrary') }}</button>
                    } @else {
                      <span class="tag ok"><span class="pill-dot" aria-hidden="true"></span>{{ t('connections.fromLibrary') }}</span>
                    }
                  </span>
                } @else if (row.scope) {
                  <span class="cn-skill-act"><button type="button" class="btn sm" [disabled]="conn.busy()" (click)="conn.importSkill(tab, row)">{{ t('connections.toLibrary') }}</button></span>
                }
              </div>
            }
          </div>
        </div>
      }
      @if (!groups().length && !missing().length) {
        <p class="cn-empty">{{ conn.skillFilter().trim() ? t('connections.noMatch', { q: conn.skillFilter() }) : t('connections.agentNoSkills', { agent: conn.meta[tab].name }) }}</p>
      }
      @if (missing().length) {
        <div class="cn-group">
          <div class="cn-gh"><span class="st-lbl">{{ t('connections.notListed', { agent: conn.meta[tab].name }) }}</span></div>
          <div class="cn-grid">
            @for (item of missing(); track item.skill.name) {
              <div class="cn-skill">
                <span class="cn-skill-head"><b class="mono">{{ marker(tab) }}{{ item.skill.name }}</b></span>
                <span class="cn-desc">{{ item.skill.description }}</span>
                <span class="cn-skill-act">
                  @for (target of item.targets; track target.scope) {
                    @if (target.state === 'same') {
                      <span class="tag ok" [title]="target.path"><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>{{ t(target.scope === 'project' ? 'connections.inProject' : 'connections.forMe') }}</span>
                    } @else {
                      <button
                        type="button"
                        class="btn sm"
                        [class.conn-update]="target.state === 'different'"
                        [title]="target.path"
                        [disabled]="conn.busy()"
                        (click)="conn.install(item.skill, target, tab)"
                      >{{ t(target.state === 'different'
                          ? (target.scope === 'project' ? 'connections.updateProject' : 'connections.updateMine')
                          : (target.scope === 'project' ? 'connections.installProject' : 'connections.installMine')) }}</button>
                    }
                  } @empty {
                    <span class="cn-dim">{{ t('connections.noTargets') }}</span>
                  }
                </span>
              </div>
            }
          </div>
        </div>
      }
      @if (!conn.folderName()) {
        <p class="cn-empty">{{ t('connections.openFolder') }}</p>
      }
    }
  }
</section>
  `,
})
export class SkillLibrary {
  protected readonly t = t;
  protected readonly conn = inject(IntegrationsState);
  protected readonly short = shortName;

  /** Groups of the active agent with only the skills the filter keeps. */
  protected readonly groups = computed(() =>
    this.conn
      .skillGroups()
      .map((g) => ({ ...g, rows: g.rows.filter((r) => this.conn.matches(r.name, r.description)) }))
      .filter((g) => g.rows.length),
  );
  protected readonly missing = computed(() =>
    this.conn.notListed().filter((i) => this.conn.matches(i.skill.name, i.skill.description)),
  );
  protected readonly library = computed(() =>
    this.conn.skills().filter((k) => this.conn.matches(k.name, k.description)),
  );

  /** How the agent calls a skill: Codex `$`, the others `/`. */
  protected marker(agent: AgentId): string {
    return agent === 'codex' ? '$' : '/';
  }

  /** The card's tag: project, user or plugin (board `Skills`). */
  protected tag(group: string): string {
    return group === 'project' ? 'project' : group === 'user' ? 'user' : group.startsWith('plugin') ? 'plugin' : '';
  }
}
