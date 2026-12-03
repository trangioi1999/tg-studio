import { Injectable, effect, inject, signal } from '@angular/core';
import { ThemeService } from '../../services/app/theme.service';
import { colorHex, withThemeColors } from '../../shared/utils/theme-colors';
import { t } from '../../i18n/translate';
/** The editor core only; the full `monaco-editor` entry also bundles language services. */
export type MonacoApi = typeof import('monaco-editor/editor/editor.api.js');

import type * as Monaco from 'monaco-editor/editor/editor.api.js';

/** What the status line under an editor shows. */
export interface EditorStatus {
  line: number;
  column: number;
  selected: number;
  lines: number;
  language: string;
}

const SIZES = { small: [11.5, 17], default: [12.5, 19], large: [14, 21] } as const;

/** Font size of a new editor, from Cài đặt › Chung › Cỡ chữ (`html[data-text-size]`). */
export function editorSize(): { fontSize: number; lineHeight: number } {
  const size = SIZES[document.documentElement.dataset['textSize'] as keyof typeof SIZES] ?? SIZES.default;
  return { fontSize: size[0], lineHeight: size[1] };
}

/** Options shared by the project viewer and the draft editor, so both feel like one editor. */
export const EDITOR_OPTIONS: Monaco.editor.IStandaloneEditorConstructionOptions = {
  automaticLayout: true,
  fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 12.5,
  lineHeight: 19,
  minimap: { enabled: true, renderCharacters: false, maxColumn: 80, showSlider: 'mouseover', scale: 1 },
  stickyScroll: { enabled: true, maxLineCount: 4 },
  bracketPairColorization: { enabled: true },
  guides: { bracketPairs: 'active', indentation: true },
  smoothScrolling: true,
  cursorSmoothCaretAnimation: 'on',
  mouseWheelZoom: true,
  scrollBeyondLastLine: false,
  renderLineHighlight: 'line',
  renderWhitespace: 'selection',
  padding: { top: 6 },
};

/** Keeps `set` up to date with the cursor, selection and model of `editor`. */
export function trackStatus(monaco: MonacoApi, editor: Monaco.editor.IStandaloneCodeEditor, set: (s: EditorStatus | null) => void): void {
  const update = () => {
    const model = editor.getModel();
    const pos = editor.getPosition();
    if (!model || !pos) return set(null);
    const sel = editor.getSelection();
    const id = model.getLanguageId();
    const language = monaco.languages.getLanguages().find((l) => l.id === id)?.aliases?.[0] ?? id;
    set({ line: pos.lineNumber, column: pos.column, selected: sel ? model.getValueInRange(sel).length : 0, lines: model.getLineCount(), language: id === 'plaintext' ? id : language });
  };
  editor.onDidChangeCursorSelection(update);
  editor.onDidChangeModel(update);
  editor.onDidChangeModelContent(update);
  update();
}

/** Alt+Z toggles word wrap, as in most editors. Returns a function that toggles it too. */
export function addWrapToggle(monaco: MonacoApi, editor: Monaco.editor.IStandaloneCodeEditor, changed: (on: boolean) => void): () => void {
  let on = false;
  const toggle = () => {
    on = !on;
    editor.updateOptions({ wordWrap: on ? 'on' : 'off' });
    changed(on);
  };
  editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.KeyZ, toggle);
  return toggle;
}

let loading: Promise<MonacoApi> | null = null;

/**
 * Loads Monaco from the app bundle on first use (no CDN, works offline).
 * Only the base worker and Monarch highlighting are included, not language services.
 */
export function loadMonaco(): Promise<MonacoApi> {
  return (loading ??= (async () => {
    (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
      getWorker: () => new Worker(new URL('./editor.worker', import.meta.url), { type: 'module' }),
    };
    // esbuild splits the CSS imported by Monaco's modules into a lazy file nothing loads,
    // so the editor's own stylesheet ships as an asset and is linked here.
    await loadStylesheet('monaco/editor.main.css');
    const [api] = await Promise.all([
      import('monaco-editor/editor/editor.api.js'),
      import('monaco-editor/basic-languages/monaco.contribution.js'),
    ]);
    return api;
  })().catch((e) => {
    loading = null;
    throw e;
  }));
}

function loadStylesheet(href: string): Promise<void> {
  const existing = document.querySelector<HTMLLinkElement>(`link[data-tg="${href}"]`);
  if (existing) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset['tg'] = href;
    link.onload = () => resolve();
    link.onerror = () => reject(new Error(t('code.ed.cssFailed', { href })));
    document.head.append(link);
  });
}

export type MonacoThemeData = Monaco.editor.IStandaloneThemeData;

export function editorTheme(read: (name: string) => string, base: 'vs' | 'vs-dark'): MonacoThemeData {
  const syntax: Record<string, string> = {
    keyword: 'keyword', 'identifier.function': 'fn', string: 'string', type: 'type',
    'type.identifier': 'type', comment: 'comment', delimiter: 'delim', number: 'number',
  };
  const colors: Record<string, string> = {
    'editor.background': '--bg', 'editor.foreground': '--text',
    'editorLineNumber.foreground': '--faint', 'editorLineNumber.activeForeground': '--muted',
    'editor.lineHighlightBackground': '--raised', 'editor.selectionBackground': '--active',
    'editorCursor.foreground': '--accent', 'editorGutter.background': '--bg',
    'editorWidget.background': '--raised', 'editorWidget.border': '--line',
    'scrollbarSlider.background': '--line', 'scrollbarSlider.hoverBackground': '--line-strong',
    'diffEditor.insertedTextBackground': '--add-bg', 'diffEditor.removedTextBackground': '--del-bg',
  };
  return {
    base, inherit: true,
    rules: Object.entries(syntax).map(([token, name]) => ({ token, foreground: colorHex(read('--syn-' + name)).slice(1, 7) })),
    colors: Object.fromEntries(Object.entries(colors).map(([key, name]) => [key, colorHex(read(name))])),
  };
}

/** Keeps the lazy Monaco API in sync without loading the editor at app startup. */
@Injectable({ providedIn: 'root' })
export class MonacoThemeService {
  private readonly theme = inject(ThemeService);
  private readonly api = signal<MonacoApi | null>(null);
  constructor() {
    effect(() => this.apply(this.api(), this.theme.resolved(), this.theme.accent()));
  }
  bind(api: MonacoApi): void {
    this.api.set(api);
    // Set before editor.create, including when the import completed after a theme change.
    this.apply(api, this.theme.resolved(), this.theme.accent());
  }
  private apply(api: MonacoApi | null, resolved: 'kiln' | 'bisque', accent: string): void {
    if (!api) return;
    const scope = document.createElement('div');
    scope.hidden = true;
    scope.dataset['accent'] = accent;
    document.body.append(scope);
    try {
      for (const [theme, name, base] of [['kiln', 'tg-dark', 'vs-dark'], ['bisque', 'tg-light', 'vs']] as const) {
        scope.dataset['theme'] = theme;
        api.editor.defineTheme(name, withThemeColors(scope, (read) => editorTheme(read, base)));
      }
      api.editor.setTheme(resolved === 'bisque' ? 'tg-light' : 'tg-dark');
    } finally { scope.remove(); }
  }
}
