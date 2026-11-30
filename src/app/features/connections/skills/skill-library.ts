import { Component, inject } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { IntegrationsState } from '../integrations.state';
import { t } from '../../../i18n/translate';

/** The Skill tab: the SKILL.md library, where each is installed, and the skills agents already see. */
@Component({
  selector: 'tg-skill-library',
  imports: [AgentAvatar],
  template: `
<section id="conn-skills" role="tabpanel" aria-labelledby="conn-skills-tab">
  <div class="conn-filters">
    <div class="conn-chips">
      @for (f of conn.filters; track f.id) {
        <button
          class="fchip"
          [attr.aria-pressed]="conn.skillFilter() === f.id"
          (click)="conn.skillFilter.set(f.id)"
        >
          {{ t(f.label) }}
        </button>
      }
    </div>
    <span class="dim">{{
      conn.folderName()
        ? t('connections.projectSkills', { name: conn.folderName()! })
        : t('connections.openFolder')
    }}</span>
  </div>
  <div class="pg-card conn-skills">
    <div class="conn-skill-row conn-skill-head">
      <span>Skill</span>
      @for (a of conn.skillAgents; track a) {
        <div class="conn-row">
          <tg-agent-avatar [agent]="a" [size]="16" />{{ conn.meta[a].name }}
          @if (conn.loading(a)) {
            <span class="dim"><span class="spin"></span> {{ t('connections.reading') }}</span>
          }
        </div>
      }
      <span></span>
    </div>
    @for (row of conn.skillRows(); track row.name) {
      <div class="conn-skill-row" [class.conn-seen-only]="!row.library">
        <div>
          <strong class="mono">{{ row.name }}</strong>
          <p class="conn-description dim">{{ row.description }}</p>
        </div>
        @for (a of conn.skillAgents; track a) {
          <div class="conn-chips conn-skill-status" [attr.aria-label]="conn.meta[a].name">
            @if (row.visible.includes(a)) {
              <span class="tag ok"><span class="pill-dot" aria-hidden="true"></span>{{ t('connections.seeing') }}</span>
            }
            @if (row.library; as k) {
              @if (a === 'claude') {
                @for (target of conn.targets()[k.name] ?? []; track target.scope) {
                  @if (target.state === 'same') {
                    <span class="tag ok" [title]="target.path"
                      ><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>{{ target.scope === 'project' ? 'repo' : t('connections.scopeMachine') }}</span
                    >
                  } @else {
                    <button
                      class="btn sm"
                      [class.conn-update]="target.state === 'different'"
                      [title]="target.path"
                      [disabled]="conn.busy()"
                      (click)="conn.install(k, target)"
                    >
                      {{ t(target.state === 'different' ? 'connections.updateIn' : 'connections.installTo', { scope: target.scope === 'project' ? 'repo' : t('connections.scopeMachine') }) }}
                    </button>
                  }
                }
                @if (!conn.targets()[k.name]?.length) {
                  <span class="dim">{{ t('connections.noTargets') }}</span>
                }
              } @else {
                <span
                  class="dim"
                  [title]="t('connections.unsupportedTitle')"
                  >{{ t('connections.unsupported') }}</span
                >
              }
            } @else if (!row.visible.includes(a)) {
              <span class="dim">—</span>
            }
          </div>
        }
        <div class="conn-chips">
          @if (row.library; as k) {
            @if (conn.confirming() === 'skill:' + k.name) {
              <div
                class="conn-confirm"
                role="group"
                [attr.aria-label]="t('connections.deleteSkillName', { name: k.name })"
              >
                <span>{{ t('connections.deleteSkillQ') }}</span
                ><button class="btn sm" (click)="conn.confirming.set(null)">{{ t('connections.cancel') }}</button
                ><button
                  class="btn sm conn-danger"
                  [disabled]="conn.busy()"
                  (click)="conn.removeSkill(k)"
                >
                  {{ t('connections.delete') }}
                </button>
              </div>
            } @else {
              <button class="btn sm" (click)="conn.editSkill(k.content)">{{ t('connections.edit') }}</button
              ><button class="btn sm" (click)="conn.confirming.set('skill:' + k.name)">
                {{ t('connections.delete') }}
              </button>
            }
          }
        </div>
      </div>
    } @empty {
      <p class="conn-empty dim">
        {{
          conn.skillFilter() === 'library'
            ? t('connections.libraryEmpty')
            : t('connections.noSkills')
        }}
      </p>
    }
    <footer class="conn-legend dim">
      <span class="conn-row"><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>{{ t('connections.legendSame') }}</span
      ><span class="conn-row conn-update"><svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>{{ t('connections.legendDiff') }}</span
      ><span class="conn-row"><span class="pill-dot" aria-hidden="true"></span>{{ t('connections.legendFound') }}</span
      ><span
        [title]="t('connections.legendTitle')"
        >{{ t('connections.legendCall') }}</span
      >
    </footer>
  </div>
</section>
  `,
})
export class SkillLibrary {
  protected readonly t = t;
  protected readonly conn = inject(IntegrationsState);
}
