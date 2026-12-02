import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { AgentBackend } from '../core/backend';
import { ProjectSettings } from '../core/protocol';
import { errorText } from '../shared/utils/errors';
import { IS_MAC } from '../shared/utils/keys';
import { t } from '../i18n/translate';

const SETUP_EXAMPLE = IS_MAC
  ? 'cp "$TG_ROOT_PATH/.env" . && npm install'
  : 'Copy-Item "$env:TG_ROOT_PATH\\.env" . ; npm install';

/** A project's hooks: the setup script of new drafts and the check after each agent turn. */
@Component({
  selector: 'tg-project-settings',
  template: `
    <form class="hk-form st-stack" (submit)="$event.preventDefault(); save()" [attr.aria-label]="t('shell.projectSettings')">
      <section class="st-group">
        <h3>{{ t('shell.newDraft') }}</h3>
        <div class="st-box">
          <div class="st-row top hk-stack">
            <label class="st-field">
              <span class="hk-label">{{ t('shell.setupScript') }}</span>
              <textarea class="st-input mono hk-area" rows="2" [placeholder]="setupExample" [value]="value().setup" (input)="patch({ setup: $any($event.target).value })"></textarea>
              <span class="hint">{{ t('shell.setupHelpBefore') }}<code>TG_ROOT_PATH</code>{{ t('shell.setupHelpAfter') }}</span>
            </label>
          </div>
        </div>
      </section>
      <section class="st-group">
        <h3>{{ t('shell.afterTurn') }}</h3>
        <div class="st-box">
          <div class="st-row top hk-stack">
            <label class="st-field">
              <span class="hk-label">{{ t('shell.checkCommand') }}</span>
              <input class="st-input mono" placeholder="npm test" [value]="value().check" (input)="patch({ check: $any($event.target).value })" />
              <span class="hint">{{ t('shell.checkHelp') }}</span>
            </label>
          </div>
          <div class="st-row">
            <div class="st-row-text"><h4>{{ t('shell.autoFix') }}</h4><p>{{ t('shell.autoFixLead') }}</p></div>
            <button type="button" class="st-switch" role="switch" [attr.aria-checked]="value().autoFix" [attr.aria-label]="t('shell.autoFix')" (click)="patch({ autoFix: !value().autoFix })"></button>
          </div>
          @if (value().autoFix) {
            <div class="st-row">
              <div class="st-row-text"><h4>{{ t('shell.maxFixRounds') }}</h4></div>
              <div class="st-seg" role="group" [attr.aria-label]="t('shell.maxFixRounds')">
                @for (n of rounds; track n) {
                  <button type="button" [attr.aria-pressed]="value().maxFixRounds === n" (click)="patch({ maxFixRounds: n })">{{ n }}</button>
                }
              </div>
            </div>
          }
        </div>
      </section>
      @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }
      <div class="hk-actions">
        @if (saved()) { <span class="ok-text" role="status">{{ t('common.saved') }}</span> }
        <button type="button" class="btn primary sm hk-save" [disabled]="busy()" (click)="save()">{{ t('common.save') }}</button>
      </div>
    </form>
  `,
})
export class ProjectSettingsForm {
  private readonly backend = inject(AgentBackend);
  readonly root = input.required<string>();
  protected readonly setupExample = SETUP_EXAMPLE;
  protected readonly rounds = [1, 2, 3, 4, 5];
  protected readonly t = t;
  protected readonly value = signal<ProjectSettings>({ setup: '', check: '', autoFix: true, maxFixRounds: 2 });
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const root = this.root();
      untracked(() => {
        this.backend.projectSettings(root)
          .then((s) => root === this.root() && this.value.set(s))
          .catch((e) => this.error.set(errorText(e)));
      });
    });
  }

  protected patch(p: Partial<ProjectSettings>): void {
    this.value.update((v) => ({ ...v, ...p }));
    this.saved.set(false);
  }

  protected async save(): Promise<void> {
    const v = this.value();
    const rounds = Number.isFinite(v.maxFixRounds) ? Math.min(5, Math.max(1, Math.round(v.maxFixRounds))) : 2;
    const settings = { ...v, maxFixRounds: rounds };
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.backend.setProjectSettings(this.root(), settings);
      this.value.set(settings);
      this.saved.set(true);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
