import { Component, HostListener, OnInit, inject } from '@angular/core';
import { IntegrationsState } from './integrations.state';
import { McpEditor } from './mcp/mcp-editor';
import { McpServers } from './mcp/mcp-servers';
import { SkillEditor } from './skills/skill-editor';
import { SkillLibrary } from './skills/skill-library';
import { t } from '../../i18n/translate';

/** Settings › Connections (boards `Connections`, `Skills`): MCP servers handed to agent sessions, and skills. */
@Component({
  selector: 'tg-integrations',
  imports: [McpEditor, McpServers, SkillEditor, SkillLibrary],
  providers: [IntegrationsState],
  template: `
    <div class="cn-page">
      <div class="cn-bar">
        <div class="cn-seg" role="tablist" [attr.aria-label]="t('connections.kind')">
          <button
            id="conn-mcp-tab"
            type="button"
            role="tab"
            aria-controls="conn-mcp"
            [attr.aria-selected]="conn.tab() === 'mcp'"
            (click)="conn.tab.set('mcp')"
          >{{ t('connections.mcpTab', { n: conn.servers().length + 1 }) }}</button>
          <button
            id="conn-skills-tab"
            type="button"
            role="tab"
            aria-controls="conn-skills"
            [attr.aria-selected]="conn.tab() === 'skills'"
            (click)="conn.tab.set('skills')"
          >{{ t('connections.skillsTab', { n: conn.skillTotal() }) }}</button>
        </div>
        <span class="cn-actions">
          @if (conn.tab() === 'mcp') {
            <button type="button" class="btn cn-dark" (click)="conn.preset('custom')">+ {{ t('connections.addServer') }}</button>
          } @else {
            <button type="button" class="btn" [disabled]="conn.busy()" (click)="conn.importFolder()">{{ t('connections.importFolder') }}</button>
            <button type="button" class="btn cn-dark" (click)="conn.editSkill(conn.skillTemplate)">+ {{ t('connections.newSkill') }}</button>
          }
        </span>
      </div>
      @if (conn.tab() === 'mcp') {
        <tg-mcp-servers />
      } @else {
        <tg-skill-library />
      }
    </div>
    <tg-mcp-editor />
    <tg-skill-editor />
    <div class="conn-toasts">
      @if (conn.error()) {
        <div class="conn-toast conn-toast-error" role="alert">
          <span>{{ conn.error() }}</span
          ><button class="icon-btn" [attr.aria-label]="t('connections.closeError')" (click)="conn.error.set(null)">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>
          </button>
        </div>
      }
      @if (conn.info()) {
        <div class="conn-toast" role="status">
          <span>{{ conn.info() }}</span
          ><button class="icon-btn" [attr.aria-label]="t('connections.closeInfo')" (click)="conn.info.set(null)"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
        </div>
      }
    </div>
  `,
})
export class Integrations implements OnInit {
  protected readonly t = t;
  protected readonly conn = inject(IntegrationsState);

  ngOnInit(): void {
    this.conn.init();
  }

  @HostListener('document:keydown.escape')
  protected closeDrawer(): void {
    this.conn.closeDrawer();
  }
}
