import { Injectable, computed, effect, signal } from '@angular/core';
import { setLang, type Lang } from '../../i18n/translate';

export type LangPref = 'system' | 'vi' | 'en';

function stored(): LangPref {
  try {
    const value = localStorage.getItem('tg.lang');
    return value === 'system' || value === 'vi' || value === 'en' ? value : 'vi';
  } catch { return 'vi'; }
}

/** The language choice (Cài đặt › Chung). Text itself goes through `t()` in `i18n/translate.ts`. */
@Injectable({ providedIn: 'root' })
export class I18nService {
  /** `tg.lang`; vi by default, since current users read Vietnamese even on an English system. */
  readonly pref = signal<LangPref>(stored());
  readonly lang = computed<Lang>(() => {
    const pref = this.pref();
    if (pref !== 'system') return pref;
    return (navigator.language ?? '').toLowerCase().startsWith('vi') ? 'vi' : 'en';
  });

  constructor() {
    // Apply at once so the first render is already in the chosen language.
    this.apply(this.lang());
    effect(() => {
      this.apply(this.lang());
      try { localStorage.setItem('tg.lang', this.pref()); } catch { /* The choice still applies for this session. */ }
    });
  }

  private apply(l: Lang): void {
    setLang(l);
    document.documentElement.lang = l;
  }
}
