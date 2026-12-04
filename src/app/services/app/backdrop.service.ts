import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { BackgroundFile } from '../../core/protocol';
import { RunsService } from '../runs/runs.service';
import { toBase64 } from '../../shared/utils/attachments';
import { appError } from '../../shared/utils/errors';
import { t } from '../../i18n/translate';
import { ThemeService } from './theme.service';
import { UiService } from './ui.service';

/** Built-in backgrounds: CSS gradients in `styles.scss` (`.bd-preset[data-preset]`), no files. */
export const BACKDROP_PRESETS = ['dune', 'mist', 'dusk', 'sage', 'ocean', 'rose', 'sunset', 'slate', 'night'] as const;
export type BackdropPreset = (typeof BACKDROP_PRESETS)[number];
export type BackdropScope = 'app' | 'home';
/** `none`, `preset:<id>`, `color:#rrggbb` (one the user picked) or `file:<id of a saved image>`. */
export type BackdropChoice = 'none' | `preset:${BackdropPreset}` | `color:${string}` | `file:${string}`;

export const MAX_BACKGROUND_BYTES = 20 * 1024 * 1024;
export const BACKDROP_LIMITS = { blur: 24, dim: 80, clear: 90 } as const;

interface Prefs { choice: BackdropChoice; blur: number; dim: number; clear: number; scope: BackdropScope }
const DEFAULTS: Prefs = { choice: 'none', blur: 8, dim: 35, clear: 28, scope: 'app' };
const KEY = 'tg.backdrop';

function clamp(n: unknown, max: number, fallback: number): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(0, Math.round(n))) : fallback;
}

function load(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    const choice = typeof raw.choice === 'string' && /^(none|preset:[a-z]+|color:#[0-9a-f]{6}|file:[0-9a-f]{32}\.(png|jpg|gif|webp))$/.test(raw.choice) ? raw.choice : DEFAULTS.choice;
    return {
      choice: choice.startsWith('preset:') && !BACKDROP_PRESETS.includes(choice.slice(7) as BackdropPreset) ? 'none' : choice,
      blur: clamp(raw.blur, BACKDROP_LIMITS.blur, DEFAULTS.blur),
      dim: clamp(raw.dim, BACKDROP_LIMITS.dim, DEFAULTS.dim),
      clear: clamp(raw.clear, BACKDROP_LIMITS.clear, DEFAULTS.clear),
      scope: raw.scope === 'home' ? 'home' : 'app',
    };
  } catch { return { ...DEFAULTS }; }
}

/**
 * The background behind the app's panes. Picked images live in the app's data folder
 * (`system/backgrounds.rs`) and are shown through `blob:` URLs; animated ones pause when
 * the window is in the background, when motion is off or the system asks for less motion.
 */
@Injectable({ providedIn: 'root' })
export class BackdropService {
  private readonly backend = inject(AgentBackend);
  private readonly theme = inject(ThemeService);
  private readonly ui = inject(UiService);
  private readonly runs = inject(RunsService);
  private readonly start = load();

  readonly choice = signal<BackdropChoice>(this.start.choice);
  readonly blur = signal(this.start.blur);
  readonly dim = signal(this.start.dim);
  /** How see-through the panes are, in percent. */
  readonly clear = signal(this.start.clear);
  readonly scope = signal<BackdropScope>(this.start.scope);
  readonly files = signal<BackgroundFile[]>([]);
  /** `blob:` URLs of the saved images, by id. */
  readonly urls = signal<Record<string, string>>({});
  readonly busy = signal(false);

  private readonly focused = signal(document.hasFocus());
  private readonly hidden = signal(document.hidden);
  private readonly reduced = signal(false);

  readonly preset = computed(() => {
    const c = this.choice();
    return c.startsWith('preset:') ? (c.slice(7) as BackdropPreset) : null;
  });
  /** A plain colour the user picked, as `#rrggbb`. */
  readonly color = computed(() => {
    const c = this.choice();
    return c.startsWith('color:') ? c.slice(6) : null;
  });
  /** The last picked colour, kept while another background is chosen. */
  readonly lastColor = signal(this.start.choice.startsWith('color:') ? this.start.choice.slice(6) : '#8fa6b8');
  readonly file = computed(() => {
    const c = this.choice();
    return c.startsWith('file:') ? this.files().find(f => f.id === c.slice(5)) ?? null : null;
  });
  readonly url = computed(() => { const f = this.file(); return f ? this.urls()[f.id] ?? null : null; });
  /** Only the welcome screen of a new conversation, or everywhere. */
  readonly visible = computed(() => {
    if (!this.preset() && !this.color() && !this.url()) return false;
    return this.scope() === 'app' || (this.ui.screen() === 'chat' && !this.runs.selected());
  });
  /** A moving image is frozen on its current frame. */
  readonly paused = computed(() => !this.focused() || this.hidden() || this.reduced() || this.theme.motion() === 'off');

  constructor() {
    const destroy = inject(DestroyRef);
    const focus = () => this.focused.set(true), blur = () => this.focused.set(false);
    const visibility = () => this.hidden.set(document.hidden);
    window.addEventListener('focus', focus);
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', visibility);
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const reduce = () => this.reduced.set(!!media?.matches);
    reduce();
    media?.addEventListener('change', reduce);
    destroy.onDestroy(() => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', visibility);
      media?.removeEventListener('change', reduce);
      Object.values(this.urls()).forEach(u => URL.revokeObjectURL(u));
    });

    effect(() => {
      const root = document.documentElement;
      if (this.visible()) {
        root.dataset['backdrop'] = '';
        root.style.setProperty('--bd-solid', `${100 - this.clear()}%`);
      } else {
        delete root.dataset['backdrop'];
        root.style.removeProperty('--bd-solid');
      }
    });
    effect(() => {
      const prefs: Prefs = { choice: this.choice(), blur: this.blur(), dim: this.dim(), clear: this.clear(), scope: this.scope() };
      try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* The choice still applies for this session. */ }
    });
    void this.refresh();
  }

  async refresh(): Promise<void> {
    let files: BackgroundFile[];
    try { files = await this.backend.listBackgrounds(); } catch { return; }
    this.files.set(files);
    // A saved choice whose file is gone falls back to no background.
    const c = this.choice();
    if (c.startsWith('file:') && !files.some(f => f.id === c.slice(5))) this.choice.set('none');
    await Promise.all(files.filter(f => !this.urls()[f.id]).map(f => this.loadUrl(f.id)));
  }

  private async loadUrl(id: string): Promise<void> {
    try {
      const url = URL.createObjectURL(await this.backend.readBackground(id));
      this.urls.update(u => ({ ...u, [id]: url }));
    } catch { /* The tile shows without a preview. */ }
  }

  /** Copies a picked file into the app and selects it. Errors go to the caller. */
  async add(file: File): Promise<void> {
    if (file.size > MAX_BACKGROUND_BYTES) throw appError('system.backgroundTooLarge', t('err.system.backgroundTooLarge'));
    this.busy.set(true);
    try {
      const saved = await this.backend.saveBackground(toBase64(await file.arrayBuffer()));
      this.files.update(f => [...f, saved]);
      await this.loadUrl(saved.id);
      this.choice.set(`file:${saved.id}`);
    } finally {
      this.busy.set(false);
    }
  }

  async remove(id: string): Promise<void> {
    await this.backend.deleteBackground(id);
    if (this.choice() === `file:${id}`) this.choice.set('none');
    this.files.update(f => f.filter(x => x.id !== id));
    const url = this.urls()[id];
    if (url) URL.revokeObjectURL(url);
    this.urls.update(({ [id]: _, ...rest }) => rest);
  }
}
