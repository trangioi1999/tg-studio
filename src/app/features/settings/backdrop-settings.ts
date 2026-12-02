import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { I18nKey, t } from '../../i18n/translate';
import { BACKDROP_LIMITS, BACKDROP_PRESETS, BackdropService } from '../../services/app/backdrop.service';
import { errorText } from '../../shared/utils/errors';

/** Cài đặt › Giao diện: the background group (tiles, then its look once one is picked). */
@Component({
  selector: 'tg-backdrop-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="st-group">
      <h3>{{ t('settings.backdrop') }}</h3>
      <div class="st-box">
        <div class="bd-pick">
          <div class="bd-tiles" role="group" [attr.aria-label]="t('settings.backdrop')">
            <button type="button" class="bd-tile bd-none" [attr.aria-pressed]="bd.choice() === 'none'" (click)="bd.choice.set('none')">{{ t('settings.backdropNone') }}</button>
            @for (preset of presets; track preset) {
              <button type="button" class="bd-tile bd-preset" [attr.data-preset]="preset" [attr.aria-pressed]="bd.choice() === 'preset:' + preset"
                [attr.aria-label]="t(presetLabel(preset))" [attr.title]="t(presetLabel(preset))" (click)="bd.choice.set(\`preset:\${preset}\`)"></button>
            }
            @for (file of bd.files(); track file.id) {
              <span class="bd-own">
                <button type="button" class="bd-tile" [attr.aria-pressed]="bd.choice() === 'file:' + file.id" [attr.aria-label]="file.animated ? t('settings.backdropAnimated') : t('settings.backdrop')" (click)="bd.choice.set(\`file:\${file.id}\`)">
                  @if (bd.urls()[file.id]; as url) { <img [src]="url" alt="" /> }
                  @if (file.animated) { <span class="bd-badge">GIF</span> }
                </button>
                <button type="button" class="bd-remove" [attr.aria-label]="t('settings.backdropRemove')" [attr.title]="t('settings.backdropRemove')" (click)="remove(file.id)">×</button>
              </span>
            }
            <label class="bd-tile bd-add" [class.busy]="bd.busy()">
              {{ bd.busy() ? t('settings.backdropSaving') : t('settings.backdropPick') }}
              <input type="file" class="sr-only" accept="image/png,image/jpeg,image/gif,image/webp" [disabled]="bd.busy()" (change)="pick($event)" />
            </label>
          </div>
          @if (error(); as e) { <p class="bd-error" role="alert">{{ e }}</p> }
        </div>
        @if (bd.choice() !== 'none') {
          <div class="st-row">
            <div class="st-row-text"><h4>{{ t('settings.backdropBlur') }}</h4></div>
            <label class="bd-range"><input type="range" min="0" [max]="limits.blur" [value]="bd.blur()" [attr.aria-label]="t('settings.backdropBlur')" (input)="bd.blur.set(+$any($event.target).value)" /><output>{{ bd.blur() }}</output></label>
          </div>
          <div class="st-row">
            <div class="st-row-text"><h4>{{ t('settings.backdropDim') }}</h4><p>{{ t('settings.backdropDimLead') }}</p></div>
            <label class="bd-range"><input type="range" min="0" [max]="limits.dim" [value]="bd.dim()" [attr.aria-label]="t('settings.backdropDim')" (input)="bd.dim.set(+$any($event.target).value)" /><output>{{ bd.dim() }}%</output></label>
          </div>
          <div class="st-row">
            <div class="st-row-text"><h4>{{ t('settings.backdropClear') }}</h4></div>
            <label class="bd-range"><input type="range" min="0" [max]="limits.clear" [value]="bd.clear()" [attr.aria-label]="t('settings.backdropClear')" (input)="bd.clear.set(+$any($event.target).value)" /><output>{{ bd.clear() }}%</output></label>
          </div>
          <div class="st-row">
            <div class="st-row-text"><h4>{{ t('settings.backdropScope') }}</h4><p>{{ t('settings.backdropScopeLead') }}</p></div>
            <div class="st-seg" role="group" [attr.aria-label]="t('settings.backdropScope')">
              <button type="button" [attr.aria-pressed]="bd.scope() === 'app'" (click)="bd.scope.set('app')">{{ t('settings.backdropScopeApp') }}</button>
              <button type="button" [attr.aria-pressed]="bd.scope() === 'home'" (click)="bd.scope.set('home')">{{ t('settings.backdropScopeHome') }}</button>
            </div>
          </div>
        }
      </div>
      <p class="st-note">{{ t('settings.backdropLead') }}</p>
    </section>
  `,
})
export class BackdropSettings {
  protected readonly t = t;
  protected readonly bd = inject(BackdropService);
  protected readonly presets = BACKDROP_PRESETS;
  protected readonly limits = BACKDROP_LIMITS;
  protected readonly error = signal<string | null>(null);

  protected presetLabel(preset: string): I18nKey {
    return `settings.backdropPreset.${preset}` as I18nKey;
  }

  protected async pick(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.error.set(null);
    try { await this.bd.add(file); } catch (e) { this.error.set(errorText(e)); }
  }

  protected async remove(id: string): Promise<void> {
    this.error.set(null);
    try { await this.bd.remove(id); } catch (e) { this.error.set(errorText(e)); }
  }
}
