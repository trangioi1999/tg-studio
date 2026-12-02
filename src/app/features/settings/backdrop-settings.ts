import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { I18nKey, t } from '../../i18n/translate';
import { BACKDROP_LIMITS, BACKDROP_PRESETS, BackdropService } from '../../services/app/backdrop.service';
import { errorText } from '../../shared/utils/errors';

/** Cài đặt › Giao diện: the background rows. Its host is `display: contents` inside `.ap-settings`. */
@Component({
  selector: 'tg-backdrop-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ap-description"><h2>{{ t('settings.backdrop') }}</h2><p>{{ t('settings.backdropLead') }}</p></div>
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
          {{ bd.busy() ? t('settings.backdropSaving') : '+ ' + t('settings.backdropPick') }}
          <input type="file" class="sr-only" accept="image/png,image/jpeg,image/gif,image/webp" [disabled]="bd.busy()" (change)="pick($event)" />
        </label>
      </div>
      @if (error(); as e) { <p class="bd-error" role="alert">{{ e }}</p> }
    </div>

    <div class="ap-description"><h2>{{ t('settings.backdropLook') }}</h2><p>{{ t('settings.backdropLookLead') }}</p></div>
    <div class="bd-sliders" [class.off]="bd.choice() === 'none'">
      <label><span>{{ t('settings.backdropBlur') }}</span>
        <input type="range" min="0" [max]="limits.blur" [value]="bd.blur()" [disabled]="bd.choice() === 'none'" (input)="bd.blur.set(+$any($event.target).value)" />
        <output>{{ bd.blur() }}</output></label>
      <label><span>{{ t('settings.backdropDim') }}</span>
        <input type="range" min="0" [max]="limits.dim" [value]="bd.dim()" [disabled]="bd.choice() === 'none'" (input)="bd.dim.set(+$any($event.target).value)" />
        <output>{{ bd.dim() }}%</output></label>
      <label><span>{{ t('settings.backdropClear') }}</span>
        <input type="range" min="0" [max]="limits.clear" [value]="bd.clear()" [disabled]="bd.choice() === 'none'" (input)="bd.clear.set(+$any($event.target).value)" />
        <output>{{ bd.clear() }}%</output></label>
    </div>

    <div class="ap-description"><h2>{{ t('settings.backdropScope') }}</h2><p>{{ t('settings.backdropScopeLead') }}</p></div>
    <div class="ap-options" role="group" [attr.aria-label]="t('settings.backdropScope')">
      <button type="button" [attr.aria-pressed]="bd.scope() === 'app'" (click)="bd.scope.set('app')">{{ t('settings.backdropScopeApp') }}</button>
      <button type="button" [attr.aria-pressed]="bd.scope() === 'home'" (click)="bd.scope.set('home')">{{ t('settings.backdropScopeHome') }}</button>
    </div>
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
