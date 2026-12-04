import { withThemeColors } from '../../shared/utils/theme-colors';
import type { XtermLike } from '../../services/app/terminals.service';

/** xterm.js, loaded on first use so it stays out of the main bundle. Its CSS is a global style (angular.json). */
export async function loadXterm(): Promise<XtermLike> {
  // CommonJS packages: a production build puts their exports under `default`, `ng serve` does not.
  const [xterm, fitAddon] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
  const pick = <T>(mod: unknown, name: string): T => {
    const m = mod as Record<string, unknown> & { default?: Record<string, unknown> };
    return (m[name] ?? m.default?.[name]) as T;
  };
  const Terminal = pick<typeof import('@xterm/xterm').Terminal>(xterm, 'Terminal');
  const FitAddon = pick<typeof import('@xterm/addon-fit').FitAddon>(fitAddon, 'FitAddon');
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  // The terminal follows the theme (docs/06 §6.1): read colours inside the terminal scope.
  const theme = () => {
    const scope = document.createElement('div');
    scope.className = 'tg-terminal-scope';
    scope.hidden = true;
    document.body.append(scope);
    try { return palette(scope); } finally { scope.remove(); }
  };
  // On a light background ANSI black is ink and white is grey (as in a light VS Code theme);
  // on a dark one black is the background and white the brightest ink.
  const palette = (root: HTMLElement) => {
    const light = document.documentElement.dataset['theme'] === 'bisque';
    return withThemeColors(root, (read) => ({
      background: read('--term-bg'), foreground: read('--text'), cursor: read('--accent'),
      selectionBackground: read('--line-strong'),
      black: read(light ? '--text-strong' : '--bg'), red: read('--fail'), green: read('--done'), yellow: read('--wait'),
      blue: read('--run'), magenta: read('--syn-keyword'), cyan: read('--syn-fn'), white: read(light ? '--muted' : '--text-2'),
      brightBlack: read(light ? '--text-2' : '--muted'), brightRed: read('--fail'), brightGreen: read('--done'),
      brightYellow: read('--wait'), brightBlue: read('--run'), brightMagenta: read('--syn-keyword'),
      brightCyan: read('--syn-fn'), brightWhite: read(light ? '--faint' : '--text-strong'),
    }));
  };
  const term = new Terminal({
    fontFamily: v('--mono', 'monospace'),
    fontSize: 12.5,
    cursorBlink: true,
    scrollback: 5000,
    theme: theme(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // Quick Open stays the app's, even while the terminal has focus.
  term.attachCustomKeyEventHandler((e) => !((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p'));
  return {
    get cols() { return term.cols; },
    get rows() { return term.rows; },
    open: (el) => term.open(el),
    write: (data) => term.write(data),
    onData: (cb) => void term.onData(cb),
    fit: () => {
      try { fit.fit(); } catch { /* hidden panel: no size yet */ }
    },
    refreshTheme: () => { term.options.theme = theme(); },
    clear: () => term.clear(),
    focus: () => term.focus(),
    dispose: () => term.dispose(),
  };
}
