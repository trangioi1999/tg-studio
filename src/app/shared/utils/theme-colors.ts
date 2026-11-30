import { t } from '../../i18n/translate';

/** Canvas converts CSS Color 4 (including oklch) to sRGB for Monaco and xterm. */
export function colorHex(value: string): string {
  if (/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value)) return value;
  if (/^#[\da-f]{3}$/i.test(value)) return '#' + [...value.slice(1)].map((c) => c + c).join('');
  // Unit tests without a stylesheet have no resolved token to convert.
  if (!value) return '#000000';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('shell.themeColorError'));
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  const hex = [r, g, b, ...(a === 255 ? [] : [a])].map((n) => n.toString(16).padStart(2, '0')).join('');
  return '#' + hex;
}

/** Resolve aliases/color-mix on a child, so inherited custom properties are expanded. */
export function withThemeColors<T>(root: HTMLElement, use: (read: (name: string) => string) => T): T {
  const probe = document.createElement('span');
  probe.hidden = true;
  root.append(probe);
  try {
    return use((name) => {
      if (!getComputedStyle(root).getPropertyValue(name).trim()) return '';
      probe.style.color = `var(${name})`;
      return colorHex(getComputedStyle(probe).color);
    });
  } finally { probe.remove(); }
}
