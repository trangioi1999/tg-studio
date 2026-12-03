import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';

export type ThemeMode = 'system' | 'dark' | 'light';
export type Accent = 'amber' | 'ember' | 'moss' | 'tide' | 'plum';
export type Motion = 'full' | 'light' | 'off';
/** Chat and code editor text (Cài đặt › Chung, board SettingsGeneral). */
export type TextSize = 'small' | 'default' | 'large';

function preference<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key) as T;
    return allowed.includes(value) ? value : fallback;
  } catch { return fallback; }
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly mode = signal<ThemeMode>(preference('tg.theme', ['system', 'dark', 'light'], 'light'));
  readonly accent = signal<Accent>(preference('tg.accent', ['amber', 'ember', 'moss', 'tide', 'plum'], 'amber'));
  readonly motion = signal<Motion>(preference('tg.motion', ['full', 'light', 'off'], 'full'));
  readonly textSize = signal<TextSize>(preference('tg.textSize', ['small', 'default', 'large'], 'default'));
  private readonly systemLight = signal(false);
  readonly resolved = computed(() => (this.mode() === 'light' || (this.mode() === 'system' && this.systemLight())) ? 'bisque' : 'kiln');

  constructor() {
    const media = window.matchMedia?.('(prefers-color-scheme: light)');
    if (media) {
      this.systemLight.set(media.matches);
      const change = () => this.systemLight.set(media.matches);
      media.addEventListener('change', change);
      inject(DestroyRef).onDestroy(() => media.removeEventListener('change', change));
    }
    effect(() => {
      const mode = this.mode(), accent = this.accent(), motion = this.motion(), textSize = this.textSize();
      Object.assign(document.documentElement.dataset, { theme: this.resolved(), accent, motion, textSize });
      try {
        localStorage.setItem('tg.theme', mode);
        localStorage.setItem('tg.accent', accent);
        localStorage.setItem('tg.motion', motion);
        localStorage.setItem('tg.textSize', textSize);
      } catch { /* Preferences remain usable when storage is unavailable. */ }
    });
  }
}
