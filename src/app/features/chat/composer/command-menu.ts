import { Component, inject } from '@angular/core';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** Skills and commands of the agent, offered after "/" (or "$" for Codex) in the composer. */
@Component({
  selector: 'tg-command-menu',
  imports: [],
  template: `
    @if (chat.cmdMenu(); as cm) {
      <div class="pop cmd-pop" role="listbox" id="cmd-list" [attr.aria-label]="t('chat.cmd.label')">
        <div class="cmd-head" aria-hidden="true">
          <span>{{ t('chat.cmd.head', { agent: short(cm.agent) }) }}</span>
          <span class="cmd-tip"><span class="kbd">tab</span>{{ t('chat.cmd.insert') }}</span>
        </div>
        @if (cm.loading) {
          <span class="mo-skels" role="status" [attr.aria-label]="t('chat.cmd.loading', { agent: cm.agent })"><span class="mo-skel"></span><span class="mo-skel"></span><span class="mo-skel"></span></span>
        } @else {
          @for (g of cm.groups; track g.group) {
            <div class="cmd-group">{{ chat.groupLabel(g.group) }}</div>
            @for (c of g.items; track c.name) {
              <button role="option" class="cmd-opt" [class.on]="cm.active === c" [attr.aria-selected]="cm.active === c"
                (mousedown)="$event.preventDefault()" (click)="chat.pickCommand(c)">
                <span class="cmd-name mono">{{ c.insert.trim() }}</span>
                @if (c.hint) { <span class="cmd-hint mono">{{ c.hint }}</span> }
                <span class="cmd-desc ellipsis">{{ c.description }}</span>
              </button>
            }
          } @empty {
            <p class="pop-note">{{ t('chat.cmd.none', { agent: cm.agent, query: cm.query }) }}</p>
          }
        }
      </div>
    }
  `,
})
export class CommandMenu {
  protected readonly t = t;
  protected readonly chat = inject(ChatState);
  protected short(name: string): string { return name.replace(/ (Code|CLI)$/, ''); }
}
