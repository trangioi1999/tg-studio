import { Component, inject, ElementRef, ViewChild } from '@angular/core';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { IntegrationsState } from '../integrations.state';
import { t } from '../../../i18n/translate';

/** The drawer that adds or edits an MCP server. */
@Component({
  selector: 'tg-mcp-editor',
  imports: [AgentAvatar],
  template: `
@if (conn.draft(); as d) {
  <div class="sheet-backdrop" (click)="conn.closeDrawer()">
    <form
      class="sheet conn-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conn-server-title"
      (click)="$event.stopPropagation()"
      (keydown)="conn.trapFocus($event)"
      (submit)="$event.preventDefault(); conn.save()"
    >
      <div class="sheet-head">
        <h3 id="conn-server-title">{{ d.id ? t('connections.editMcp') : t('connections.addMcp') }}</h3>
        <span class="spacer"></span
        ><button
          type="button"
          class="icon-btn"
          [attr.aria-label]="t('connections.closeDrawer')"
          (click)="conn.closeDrawer()"
        >
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>
        </button>
      </div>
      @if (!d.id) {
        <div class="field">
          <span>{{ t('connections.startFrom') }}</span>
          <div class="conn-chips">
            @for (p of conn.presets; track p.id) {
              <button type="button" class="fchip" (click)="conn.preset(p.id)">{{ p.key ? t(p.key) : p.label }}</button>
            }
          </div>
        </div>
      }
      <div class="conn-segment" role="group" [attr.aria-label]="t('connections.transport')">
        <button
          type="button"
          [attr.aria-pressed]="d.transport === 'stdio'"
          (click)="conn.patch({ transport: 'stdio' })"
        >
          {{ t('connections.stdio') }}</button
        ><button
          type="button"
          [attr.aria-pressed]="d.transport === 'http'"
          (click)="conn.patch({ transport: 'http' })"
        >
          http · URL
        </button>
      </div>
      <label class="field"
        >{{ t('connections.name') }}<input
          #drawerFocus
          class="mono"
          [value]="d.name"
          (input)="conn.patch({ name: $any($event.target).value })"
          required
      /></label>
      @if (d.transport === 'stdio') {
        <label class="field"
          >{{ t('connections.command') }}<input
            class="mono"
            [value]="d.command ?? ''"
            (input)="conn.patch({ command: $any($event.target).value })"
            placeholder="npx"
        /></label>
        <label class="field"
          >{{ t('connections.args') }}<textarea
            class="mono"
            rows="3"
            [value]="d.args.join('\\n')"
            (input)="conn.patch({ args: conn.lines($any($event.target).value) })"
          ></textarea>
        </label>
      } @else {
        <label class="field"
          >URL<input
            class="mono"
            [value]="d.url ?? ''"
            (input)="conn.patch({ url: $any($event.target).value })"
            placeholder="https://…/mcp"
        /></label>
      }
      <div class="field">
        <span>{{ d.transport === 'stdio' ? t('connections.env') : t('connections.headers') }}</span>
        @for (
          pair of d.transport === 'stdio' ? d.env : d.headers;
          track $index;
          let i = $index
        ) {
          <div class="conn-pair">
            <input
              class="mono"
              [attr.aria-label]="t('connections.pairName')"
              [placeholder]="t('connections.name')"
              [value]="pair.name"
              (input)="conn.patchPair(i, { name: $any($event.target).value })"
            /><input
              [type]="d.transport === 'stdio' ? 'password' : 'text'"
              [attr.aria-label]="t('connections.value')"
              [placeholder]="t('connections.value')"
              autocomplete="off"
              [value]="pair.value"
              (input)="conn.patchPair(i, { value: $any($event.target).value })"
            /><button
              class="icon-btn"
              type="button"
              [attr.aria-label]="t('connections.removeRow', { n: i + 1 })"
              (click)="conn.removePair(i)"
            >
              <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>
            </button>
          </div>
        }
        <button type="button" class="btn sm conn-pair-add" (click)="conn.addPair()">
          <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>{{ d.transport === 'stdio' ? t('connections.addVar') : t('connections.addHeader') }}
        </button>
      </div>
      <div class="field">
        <span>{{ t('connections.enableFor') }}</span>
        <div class="conn-chips">
          @for (a of conn.agents; track a) {
            <button
              type="button"
              class="fchip"
              [attr.aria-pressed]="d.agents.includes(a)"
              (click)="conn.patch({ agents: conn.flip(d.agents, a) })"
            >
              <tg-agent-avatar [agent]="a" [size]="14" />{{ conn.meta[a].name }}
            </button>
          }
        </div>
      </div>
      <div class="field">
        <span>{{ t('connections.lblScope') }}</span>
        <div class="conn-segment" role="group" [attr.aria-label]="t('connections.lblScope')">
          <button type="button" [attr.aria-pressed]="!d.projects.length" (click)="conn.patch({ projects: [] })">
            {{ t('connections.allProjects') }}</button
          >@if (conn.repoRoot(); as root) {<button
            type="button"
            [attr.aria-pressed]="d.projects.length === 1 && d.projects[0] === root"
            (click)="conn.patch({ projects: [root] })"
          >{{ t('connections.scopeThis', { name: conn.projectName(root) }) }}</button>}
          @if (d.projects.length && !(d.projects.length === 1 && d.projects[0] === conn.repoRoot())) {
            <button type="button" aria-pressed="true">{{ t('connections.scopeThis', { name: scopeNames(d.projects) }) }}</button>
          }
        </div>
      </div>
      <p class="dim">{{ t('connections.localNote') }}</p>
      <div class="sheet-foot">
        <span class="spacer"></span
        ><button class="btn" type="button" (click)="conn.closeDrawer()">{{ t('common.cancel') }}</button
        ><button class="btn primary" type="submit" [disabled]="conn.busy()">{{ t('connections.saveServer') }}</button>
      </div>
    </form>
  </div>
}
  `,
})
export class McpEditor {
  protected readonly t = t;
  protected readonly conn = inject(IntegrationsState);

  protected scopeNames(roots: string[]): string {
    return roots.map((r) => this.conn.projectName(r)).join(', ');
  }
  /** The drawer takes the focus when it opens. */
  @ViewChild('drawerFocus') set drawerFocus(element: ElementRef<HTMLElement> | undefined) {
    if (element) element.nativeElement.focus();
  }
}
