import { Component, computed, inject, input, output, signal } from '@angular/core';
import { AgentBackend } from '../../../core/backend';
import { AgentId, LoginBrowserState, LoginMode } from '../../../core/protocol';
import { I18nKey, t } from '../../../i18n/translate';
import { errorText } from '../../../shared/utils/errors';

/** Where a sign-in page opens: a profile of the account's own, a private window, or the default browser. */
@Component({
  selector: 'tg-login-browser',
  template: `
    @if (state(); as s) {
      <div class="ac-browser">
        <div class="ac-browser-row">
          <span class="st-lbl">{{ t('accounts.browser.label') }}</span>
          <div class="st-seg" role="group" [attr.aria-label]="t('accounts.browser.label')">
            @for (m of modes; track m) {
              <button type="button" [attr.aria-pressed]="s.settings.mode === m" [disabled]="busy() || (m !== 'default' && !s.browsers.length)" (click)="pick(m)">{{ t(modeKey(m)) }}</button>
            }
          </div>
          @if (s.settings.mode !== 'default' && s.browsers.length > 1) {
            <select class="st-input ac-browser-pick" [attr.aria-label]="t('accounts.browser.which')" [disabled]="busy()" (change)="pickBrowser($any($event.target).value)">
              @for (b of s.browsers; track b.id) { <option [value]="b.id" [selected]="b.id === s.settings.browser">{{ b.name }}</option> }
            </select>
          } @else if (s.settings.mode !== 'default' && s.browsers.length === 1) {
            <span class="ac-browser-name">{{ s.browsers[0].name }}</span>
          }
        </div>
        <small class="ac-browser-hint">{{ hint() }}</small>
        @if (error()) { <small class="ac-error" role="alert">{{ error() }}</small> }
      </div>
    }
  `,
})
export class LoginBrowserPicker {
  protected readonly t = t;
  private readonly backend = inject(AgentBackend);
  readonly agent = input.required<AgentId>();
  readonly state = input<LoginBrowserState | null>(null);
  readonly changed = output<LoginBrowserState>();
  protected readonly modes: LoginMode[] = ['profile', 'private', 'default'];
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly hint = computed(() => {
    const s = this.state();
    if (!s) return '';
    if (!s.browsers.length) return t('accounts.browser.none');
    const mode = t(`accounts.browser.hint.${s.settings.mode}` as I18nKey);
    return this.agent() === 'codex' && s.settings.mode !== 'default' ? `${mode} ${t('accounts.browser.deviceHint')}` : mode;
  });

  protected modeKey(m: LoginMode): I18nKey { return `accounts.browser.mode.${m}` as I18nKey; }

  protected pick(mode: LoginMode): void {
    const s = this.state();
    if (!s || s.settings.mode === mode) return;
    void this.save({ mode, browser: s.settings.browser ?? s.browsers[0]?.id ?? null });
  }

  protected pickBrowser(browser: string): void {
    const s = this.state();
    if (s) void this.save({ mode: s.settings.mode, browser });
  }

  private async save(settings: LoginBrowserState['settings']): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.changed.emit(await this.backend.setLoginBrowser(settings));
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
