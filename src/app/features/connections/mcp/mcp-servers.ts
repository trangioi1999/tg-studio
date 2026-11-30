import { Component, inject } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { IntegrationsState } from '../integrations.state';
import { t } from '../../../i18n/translate';

/** The MCP tab: tg-bridge, presets, and each server with the agents it is on for. */
@Component({
  selector: 'tg-mcp-servers',
  imports: [AgentAvatar],
  template: `
<section id="conn-mcp" role="tabpanel" aria-labelledby="conn-mcp-tab">
  <div class="pg-card conn-bridge">
    <div class="conn-bridge-icon" aria-hidden="true">
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
      >
        <path d="M3 17c3-6 15-6 18 0M6 13.5V17M12 11.5V17M18 13.5V17M2 17h20" />
      </svg>
    </div>
    <div class="conn-grow">
      <h2>tg-bridge <span class="tag ok">{{ t('connections.builtIn') }}</span></h2>
      <div class="dim" [title]="t('connections.bridgeTitle')">
        {{ t('connections.bridgeLead') }}
      </div>
      <div class="conn-chips">
        @for (tool of conn.bridgeTools; track tool.name) {
          <span class="conn-tool mono" [title]="t(tool.description)">{{ tool.name }}</span>
        }
      </div>
    </div>
    <div class="conn-bridge-switch">
      <div class="conn-row">
        <span>{{ t('connections.bridgeSwitch') }}</span
        ><button
          class="switch"
          role="switch"
          [attr.aria-label]="t('connections.bridgeSwitch')"
          [attr.aria-checked]="conn.bridgeOn()"
          [disabled]="conn.busy()"
          (click)="conn.setBridge(!conn.bridgeOn())"
        ></button>
      </div>
      <span class="dim">{{ t('connections.newRuns') }}</span>
    </div>
  </div>
  <div class="conn-section-head">
    <h2>{{ t('connections.yourServers') }}</h2>
    <span
      class="dim"
      [title]="t('connections.serversTitle')"
      >{{ t('connections.serversNote') }}</span
    >
  </div>
  @if (!conn.servers().length) {
    <p class="dim">{{ t('connections.noServers') }}</p>
  }
  <div class="conn-servers">
    @for (s of conn.servers(); track s.id) {
      <article class="pg-card conn-server">
        <div class="conn-row">
          <span class="conn-initials">{{ s.name.slice(0, 2).toUpperCase() }}</span>
          <div class="conn-grow">
            <strong>{{ s.name }}</strong>
            <div class="dim">
              {{ s.transport }} ·
              {{
                s.transport === 'stdio'
                  ? t('connections.envCount', { n: s.env.length })
                  : t('connections.headerCount', { n: s.headers.length })
              }}
            </div>
          </div>
          <button
            class="btn sm"
            (click)="conn.edit(s)"
            [attr.aria-label]="t('connections.editServer', { name: s.name })"
          >
            {{ t('connections.edit') }}
          </button>
        </div>
        <div class="conn-command mono" [title]="conn.target(s)">{{ conn.target(s) }}</div>
        <div class="conn-chips">
          @for (a of conn.agents; track a) {
            <button
              class="fchip conn-agent"
              [attr.aria-pressed]="s.agents.includes(a)"
              [attr.aria-label]="t('connections.serverFor', { server: s.name, agent: conn.meta[a].name })"
              [disabled]="conn.busy()"
              (click)="conn.toggle(s, a)"
            >
              <tg-agent-avatar [agent]="a" [size]="14" />{{ conn.meta[a].name }}
            </button>
          }
        </div>
        @if (conn.confirming() === 'server:' + s.id) {
          <div class="conn-confirm" role="group" [attr.aria-label]="t('connections.deleteName', { name: s.name })">
            <span>{{ t('connections.deleteServerQ') }}</span
            ><button class="btn sm" (click)="conn.confirming.set(null)">{{ t('connections.cancel') }}</button
            ><button class="btn sm conn-danger" [disabled]="conn.busy()" (click)="conn.remove(s)">
              {{ t('connections.delete') }}
            </button>
          </div>
        } @else {
          <button class="btn sm conn-delete" (click)="conn.confirming.set('server:' + s.id)">
            {{ t('connections.delete') }}
          </button>
        }
      </article>
    }
    <article class="pg-card conn-server conn-add">
      <button class="conn-add-button" (click)="conn.preset('custom')">
        <span aria-hidden="true"><svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span>{{ t('connections.addServer') }}
      </button>
      <div class="conn-chips">
        @for (p of conn.presets; track p.id) {
          <button class="fchip" (click)="conn.preset(p.id)">{{ p.key ? t(p.key) : p.label }}</button>
        }
      </div>
    </article>
  </div>
</section>
  `,
})
export class McpServers {
  protected readonly t = t;
  protected readonly conn = inject(IntegrationsState);
}
