import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { I18nKey, t } from '../../i18n/translate';
import { BACKDROP_PRESETS, BackdropService } from '../../services/app/backdrop.service';
import { errorText } from '../../shared/utils/errors';

/** Cài đặt › Chung: the backdrop card (board SettingsGeneral): tiles, then how solid the panels stay. */
@Component({
  selector: 'tg-backdrop-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="st-box gn-card bd-card">
      <div class="gn-card-head"><b>{{ t('settings.backdrop') }}</b><span>{{ t('settings.backdropBoardLead') }}</span></div>
      <div class="bd-tiles" role="group" [attr.aria-label]="t('settings.backdrop')">
        <button type="button" class="bd-tile" [attr.aria-pressed]="bd.choice() === 'none'" (click)="bd.choice.set('none')"><span class="bd-pic bd-none"></span>{{ t('settings.backdropNone') }}</button>
        @for (preset of presets; track preset) {
          <button type="button" class="bd-tile" [attr.aria-pressed]="bd.choice() === 'preset:' + preset" (click)="bd.choice.set(\`preset:\${preset}\`)"><span class="bd-pic bd-preset" [attr.data-preset]="preset"></span>{{ t(presetLabel(preset)) }}</button>
        }
        <label class="bd-tile" [attr.aria-pressed]="!!bd.color()">
          <span class="bd-pic bd-color" [style.background-color]="bd.lastColor()"><span class="bd-badge">{{ t('settings.backdropColor') }}</span></span>{{ t('settings.backdropColorPick') }}
          <input type="color" class="sr-only" [value]="bd.lastColor()" [attr.aria-label]="t('settings.backdropColorPick')" (input)="color($any($event.target).value)" (click)="color(bd.lastColor())" />
        </label>
        @for (file of bd.files(); track file.id) {
          <span class="bd-own">
            <button type="button" class="bd-tile" [attr.aria-pressed]="bd.choice() === 'file:' + file.id" (click)="bd.choice.set(\`file:\${file.id}\`)">
              <span class="bd-pic">@if (bd.urls()[file.id]; as url) { <img [src]="url" alt="" /> }@if (file.animated) { <span class="bd-badge">GIF</span> }</span>{{ file.animated ? t('settings.backdropAnimated') : t('settings.backdropYours') }}
            </button>
            <button type="button" class="bd-remove" [attr.aria-label]="t('settings.backdropRemove')" [attr.title]="t('settings.backdropRemove')" (click)="remove(file.id)">×</button>
          </span>
        }
        <label class="bd-tile" [class.busy]="bd.busy()">
          <span class="bd-pic bd-add"></span>{{ bd.busy() ? t('settings.backdropSaving') : t('settings.backdropPick') }}
          <input type="file" class="sr-only" accept="image/png,image/jpeg,image/gif,image/webp" [disabled]="bd.busy()" (change)="pick($event)" />
        </label>
      </div>
      @if (error(); as e) { <p class="bd-error" role="alert">{{ e }}</p> }
      <label class="bd-opacity">
        <span>{{ t('settings.backdropOpacity') }}</span>
        <input type="range" min="10" max="100" [value]="100 - bd.clear()" [attr.aria-label]="t('settings.backdropOpacity')" [style.--pct]="(100 - bd.clear()) + '%'" (input)="bd.clear.set(100 - +$any($event.target).value)" />
        <span class="mono">{{ 100 - bd.clear() }}%</span>
      </label>
    </div>
  `,
})
export class BackdropSettings {
  protected readonly t = t;
  protected readonly bd = inject(BackdropService);
  protected readonly presets = BACKDROP_PRESETS;
  protected readonly error = signal<string | null>(null);

  protected presetLabel(preset: string): I18nKey {
    return `settings.backdropPreset.${preset}` as I18nKey;
  }

  /** A plain colour as the background; the value comes from the colour picker (`#rrggbb`). */
  protected color(value: string): void {
    const hex = value.toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hex)) return;
    this.bd.lastColor.set(hex);
    this.bd.choice.set(`color:${hex}`);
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
