import { Component, inject } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { IntegrationsState } from '../integrations.state';
import { I18nKey, t } from '../../../i18n/translate';
import { AgentId, McpServer } from '../../../core/protocol';
import { AGENT_META } from '../../../services/agents/agent-meta';

const STATUS: Record<'ok' | 'fail' | 'off' | 'untested', I18nKey> = {
  ok: 'connections.statusOk',
  fail: 'connections.statusFail',
  off: 'connections.statusOff',
  untested: 'connections.statusUntested',
};

/** The MCP tab (board `Connections`): tg-bridge and each server on the left, the selected one's card on the right. */
@Component({
  selector: 'tg-mcp-servers',
  imports: [AgentAvatar],
  template: `
<section id="conn-mcp" class="cn-mcp" role="tabpanel" aria-labelledby="conn-mcp-tab">
  <div class="cn-list">
    <div class="cn-row" [class.on]="conn.current() === 'bridge'">
      <button type="button" class="cn-pick" [attr.aria-current]="conn.current() === 'bridge'" (click)="conn.selected.set('bridge')">
        <span class="cn-key" aria-hidden="true">TG</span>
        <span class="cn-text"><b>tg-bridge</b><span class="cn-sub">{{ t('connections.bridgeSummary') }}</span></span>
        <span class="st-status">{{ conn.bridgeOn() ? t('connections.statusAlwaysOn') : t('connections.statusOff') }}</span>
      </button>
      <button
        type="button"
        class="st-switch"
        role="switch"
        [attr.aria-label]="t('connections.bridgeSwitch')"
        [attr.aria-checked]="conn.bridgeOn()"
        [disabled]="conn.busy()"
        (click)="conn.setBridge(!conn.bridgeOn())"
      ></button>
    </div>
    @for (s of conn.servers(); track s.id) {
      <div class="cn-row" [class.on]="conn.current() === s">
        <button type="button" class="cn-pick" [attr.aria-current]="conn.current() === s" (click)="conn.selected.set(s.id)">
          <span class="cn-key" aria-hidden="true">{{ initials(s) }}</span>
          <span class="cn-text"><b>{{ s.name }}</b><span class="cn-sub" [title]="conn.summary(s)">{{ conn.summary(s) }}</span></span>
          <span class="st-status" [class.ok]="conn.status(s) === 'ok'" [class.fail]="conn.status(s) === 'fail'">{{ t(statusKey(s)) }}</span>
        </button>
        <button
          type="button"
          class="st-switch"
          role="switch"
          [attr.aria-label]="t('connections.serverSwitch', { name: s.name })"
          [attr.aria-checked]="s.enabled"
          [disabled]="conn.busy()"
          (click)="conn.setEnabled(s, !s.enabled)"
        ></button>
      </div>
    }
  </div>

  @if (conn.current(); as cur) {
    <article class="cn-card" aria-live="polite">
      @if (cur === 'bridge') {
        <div class="cn-card-head">
          <span class="cn-key" aria-hidden="true">TG</span><b>tg-bridge</b>
          <span class="st-status">{{ conn.bridgeOn() ? t('connections.statusAlwaysOn') : t('connections.statusOff') }}</span>
        </div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblCommand') }}</span><span class="cn-cmd mono">tg-studio --mcp-bridge</span></div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblSecrets') }}</span><span class="cn-val">{{ t('connections.bridgeTitle') }}</span></div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblAvailable') }}</span>
          <div class="cn-agents">
            @for (a of conn.agents; track a) {
              <span class="cn-agent" aria-pressed="true"><tg-agent-avatar [agent]="a" [size]="14" />{{ short(a) }}</span>
            }
          </div>
        </div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblScope') }}</span><span class="cn-val">{{ t('connections.allProjects') }}</span></div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblTools', { n: conn.bridgeTools.length }) }}</span>
          <span class="cn-tools mono">
            @for (tool of conn.bridgeTools; track tool.name; let last = $last) {
              <span [title]="t(tool.description)">{{ tool.name }}</span>@if (!last) { · }
            }
          </span>
        </div>
        <p class="cn-note">{{ t('connections.bridgeLead') }} {{ t('connections.newRuns') }}.</p>
      } @else {
        <div class="cn-card-head">
          <span class="cn-key" aria-hidden="true">{{ initials(cur) }}</span><b>{{ cur.name }}</b>
          <span class="st-status" [class.ok]="conn.status(cur) === 'ok'" [class.fail]="conn.status(cur) === 'fail'">{{ t(statusKey(cur)) }}</span>
        </div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblCommand') }}</span><span class="cn-cmd mono">{{ conn.target(cur) }}</span></div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblSecrets') }}</span>
          <span class="cn-val">{{ conn.secretNames(cur).length ? t('connections.inKeychain', { names: conn.secretNames(cur).join(', ') }) : t('connections.noSecrets') }}</span>
        </div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblAvailable') }}</span>
          <div class="cn-agents">
            @for (a of conn.agents; track a) {
              <button
                type="button"
                class="cn-agent"
                [attr.aria-pressed]="cur.agents.includes(a)"
                [attr.aria-label]="t('connections.serverFor', { server: cur.name, agent: conn.meta[a].name })"
                [disabled]="conn.busy()"
                (click)="conn.toggle(cur, a)"
              ><tg-agent-avatar [agent]="a" [size]="14" />{{ short(a) }}</button>
            }
          </div>
        </div>
        <div class="cn-field"><span class="st-lbl">{{ t('connections.lblScope') }}</span>
          <span class="cn-val">{{ cur.projects.length ? projects(cur) : t('connections.allProjects') }}</span>
        </div>
        <div class="cn-field">
          @if (cur.tested; as tested) {
            @if (tested.ok) {
              <span class="st-lbl">{{ t('connections.lblTools', { n: tested.tools.length }) }}</span>
              <span class="cn-tools mono">{{ tools(tested.tools) }}</span>
            } @else {
              <span class="st-lbl">{{ t('connections.lblTools', { n: 0 }) }}</span>
              <span class="cn-tools cn-err mono">{{ tested.error ?? t('connections.testFailed') }}</span>
            }
          } @else {
            <span class="st-lbl">{{ t('connections.lblTools', { n: '—' }) }}</span>
            <span class="cn-val cn-dim">{{ t('connections.untestedTools') }}</span>
          }
        </div>
        @if (conn.confirming() === 'server:' + cur.id) {
          <div class="conn-confirm" role="group" [attr.aria-label]="t('connections.deleteName', { name: cur.name })">
            <span>{{ t('connections.deleteServerQ') }}</span
            ><button type="button" class="btn sm" (click)="conn.confirming.set(null)">{{ t('common.cancel') }}</button
            ><button type="button" class="btn sm conn-danger" [disabled]="conn.busy()" (click)="conn.remove(cur)">{{ t('connections.remove') }}</button>
          </div>
        } @else {
          <div class="cn-card-actions">
            <button type="button" class="btn" [disabled]="conn.busy()" (click)="conn.test(cur)">
              {{ conn.testing() === cur.id ? t('connections.testing') : t('connections.testConnection') }}
            </button>
            <button type="button" class="btn" [attr.aria-label]="t('connections.editServer', { name: cur.name })" (click)="conn.edit(cur)">{{ t('connections.edit') }}</button>
            <button type="button" class="btn cn-remove" (click)="conn.confirming.set('server:' + cur.id)">{{ t('connections.remove') }}</button>
          </div>
        }
      }
    </article>
  }
</section>
  `,
})
export class McpServers {
  protected readonly t = t;
  protected readonly conn = inject(IntegrationsState);

  protected short(a: AgentId): string {
    return AGENT_META[a].name.replace(/ (Code|CLI)$/, '');
  }

  protected initials(s: McpServer): string {
    return s.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
  }

  protected statusKey(s: McpServer): I18nKey {
    return STATUS[this.conn.status(s)];
  }

  protected projects(s: McpServer): string {
    return s.projects.map((p) => this.conn.projectName(p)).join(', ');
  }

  /** The first five tool names, then `…` (board `Connections`). */
  protected tools(list: string[]): string {
    return list.slice(0, 5).join(' · ') + (list.length > 5 ? ' …' : '');
  }
}
