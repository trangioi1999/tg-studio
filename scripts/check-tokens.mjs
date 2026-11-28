import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.scss', import.meta.url), 'utf8');
// Preserve offsets so diagnostics point to the original stylesheet.
const source = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
const themes = { kiln: new Set(), bisque: new Set() };
const errors = [];
const outside = source.replace(/([^{}]+)\{([^{}]*)\}/g, (block, selector, body) => {
  const selectors = selector.trim().split(',').map((s) => s.trim());
  const tokenSelector = /^(?::root|\[data-theme=['"](?:kiln|bisque)['"]\]|\[data-accent=['"](?:ember|moss|tide|plum)['"]\])+$/;
  if (!selectors.every((s) => tokenSelector.test(s))) return block;
  for (const theme of ['kiln', 'bisque']) {
    if (selectors.includes(`[data-theme='${theme}']`) || selectors.includes(`[data-theme="${theme}"]`)) {
      for (const match of body.matchAll(/(--[\w-]+)\s*:/g)) themes[theme].add(match[1]);
    }
  }
  return block.replace(/[^\n]/g, ' ');
}).replace(/--win-close\s*:[^;]+;/g, (value) => ' '.repeat(value.length));
for (const match of outside.matchAll(/#[\da-f]{3,8}\b|\b(?:rgba?|oklch)\(/gi)) {
  errors.push(`Dòng ${outside.slice(0, match.index).split('\n').length}: màu ngoài khối token: ${match[0]}`);
}
for (const theme of ['kiln', 'bisque']) {
  const other = theme === 'kiln' ? 'bisque' : 'kiln';
  if (!themes[theme].size) errors.push(`Thiếu khối token ${theme}`);
  for (const token of themes[theme]) if (!themes[other].has(token)) errors.push(`${other} thiếu ${token}`);
}
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
else console.log('Token Kiln/Bisque hợp lệ.');
