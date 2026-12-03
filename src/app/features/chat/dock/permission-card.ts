import { Component, ElementRef, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { AgentId, PermissionOption, PermissionRequest } from '../../../core/protocol';
import { KEYS } from '../../../shared/utils/keys';
import { errorText } from '../../../shared/utils/errors';
import { RunsService } from '../../../services/runs/runs.service';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { Mascot } from '../../../shared/ui/mascot';
import { t } from '../../../i18n/translate';

/**
 * An approval card. "Always allow" always answers with the once-only option and
 * asks the core to save its own narrow rule. The agent's `allow_always` option is
 * never sent, because the agent decides what that covers, often a whole tool.
 */
@Component({
  selector: 'tg-permission-card',
  imports: [Mascot],
  template: `
    <section class="permission" tabindex="-1" role="alertdialog" [attr.aria-label]="t('chat.perm.askLabel', { title: title() })"
      (keydown.meta.enter)="allowOnce()" (keydown.control.enter)="allowOnce()"
      (keydown.meta.backspace)="deny()" (keydown.control.backspace)="deny()">
      <div class="permission-head">
        <span class="permission-tegi"><tg-mascot pose="waiting" [size]="36" /><span class="permission-dot" aria-hidden="true"></span></span>
        <span class="permission-who">
          <b class="ellipsis">{{ heading() }}</b>
          <span class="permission-hold">{{ t('chat.perm.tegiHolds') }}</span>
        </span>
        <!-- A title that only repeats the command would say it twice. -->
        @if (title().trim() !== command()?.trim()) { <span class="permission-meta ellipsis">{{ title() }}</span> }
      </div>
      @if (command(); as c) { <code>{{ c }}</code> }
      <div class="permission-actions">
        @if (once(); as o) {
          <button class="btn permission-allow" [disabled]="busy()" aria-keyshortcuts="Meta+Enter Control+Enter" (click)="answer(o, false)">{{ t('chat.perm.once') }}<span class="permission-key">{{ keys.enter }}</span></button>
          @if (request().rule; as rule) {
            <button class="btn" [disabled]="busy()" (click)="answer(o, true)">{{ t('chat.perm.always') }} <span class="mono">{{ rule }}</span></button>
          }
        }
        @if (reject(); as o) {
          <button class="btn deny" [disabled]="busy()" aria-keyshortcuts="Meta+Backspace Control+Backspace" (click)="answer(o, false)">{{ t('chat.perm.deny') }}</button>
        }
      </div>
      @if (error()) { <p class="error-text">{{ error() }}</p> }
    </section>
  `,
})
export class PermissionCard {
  protected readonly t = t;
  protected readonly keys = KEYS;
  private readonly runs = inject(RunsService);
  readonly runId = input.required<string>();
  readonly agent = input.required<AgentId>();
  readonly request = input.required<PermissionRequest>();

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly title = computed(() => this.request().toolCall.title ?? t('chat.perm.defaultTitle'));
  protected readonly command = computed(() => {
    const c = this.request().toolCall.rawInput?.command;
    return Array.isArray(c) ? c.join(' ') : (c ?? null);
  });
  /** Boards `Chat`/`ChatDark`: "Claude wants to run a command". */
  protected readonly heading = computed(() => {
    const agent = AGENT_META[this.agent()].name.replace(/ (Code|CLI)$/, '');
    if (this.command()) return t('chat.perm.wantsRun', { agent });
    if (this.request().toolCall.kind === 'edit') return t('chat.perm.wantsEdit', { agent });
    return t('chat.perm.wantsTool', { agent });
  });
  protected readonly once = computed(() => this.find('allow_once'));
  protected readonly reject = computed(() => this.find('reject_once') ?? this.find('reject_always'));

  constructor() {
    // Takes keyboard focus so the shortcuts work without reaching for the mouse.
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => host.nativeElement.querySelector<HTMLElement>('.permission')?.focus());
  }

  protected allowOnce(): void {
    const option = this.once();
    if (option) void this.answer(option, false);
  }

  protected deny(): void {
    const option = this.reject();
    if (option) void this.answer(option, false);
  }

  protected async answer(option: PermissionOption, always: boolean): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.runs.respondPermission(this.runId(), this.request().requestId, option.optionId, always);
    } catch (e) {
      this.error.set(errorText(e));
      this.busy.set(false);
    }
  }

  private find(kind: PermissionOption['kind']): PermissionOption | undefined {
    return this.request().options.find((o) => o.kind === kind);
  }
}
