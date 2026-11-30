// Finds UI text not yet behind t(): every line of src/app/**/*.ts (or of the folders/files given)
// that still holds a Vietnamese letter outside comments.
//   npm run check:i18n                         whole app
//   npm run check:i18n -- src/app/features/x   only those folders or files
// Skipped: *.spec.ts, src/app/i18n/**, src/app/core/mock/**, and lines marked `// i18n: agent`
// (text sent to agents stays Vietnamese).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = process.cwd();
const targets = process.argv.slice(2).length ? process.argv.slice(2) : ['src/app'];
const skipped = (path) => {
  const rel = relative(root, path).split(sep).join('/');
  return rel.endsWith('.spec.ts') || rel.startsWith('src/app/i18n/') || rel.startsWith('src/app/core/mock/');
};
// Letters only Vietnamese uses among what the UI shows: vowels with tone or hat marks, ă, đ, ơ, ư,
// and the whole Latin Extended Additional block (ạ…ỹ).
const vietnamese = /[àáâãèéêìíòóôõùúýăđĩũơưÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐĨŨƠƯẠ-ỹ]/;

function files(path) {
  let stat;
  try { stat = statSync(path); } catch { console.error(`Không thấy ${path}`); process.exitCode = 2; return []; }
  if (stat.isFile()) return path.endsWith('.ts') && !skipped(path) ? [path] : [];
  return readdirSync(path).sort().flatMap((name) => (name === 'node_modules' ? [] : files(join(path, name))));
}

/** A `/` starts a regex literal (not a division) after these, so quotes inside it are not strings. */
function regexAllowed(before) {
  const tail = before.trimEnd();
  return !tail || /[(,=:[!&|?{};+\-*%<>~^]$/.test(tail) || /\b(?:return|typeof|case|in|of)$/.test(tail);
}

function copyRegex(source, start, emit) {
  let i = start + 1, inClass = false;
  for (; i < source.length && source[i] !== '\n'; i++) {
    const c = source[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) break;
  }
  emit(source.slice(start, i + 1));
  return i;
}

/** Blanks out comments, keeping strings, template literals and line breaks where they were. */
function stripComments(source) {
  let out = '';
  let state = 'code';
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (state === 'line') {
      if (c === '\n') { state = 'code'; out += c; } else out += ' ';
    } else if (state === 'block') {
      if (c === '*' && next === '/') { state = 'code'; out += '  '; i++; } else out += c === '\n' ? c : ' ';
    } else if (state === 'code') {
      if (c === '/' && next === '/') { state = 'line'; out += '  '; i++; }
      else if (c === '/' && next === '*') { state = 'block'; out += '  '; i++; }
      else if (c === '/' && regexAllowed(out)) i = copyRegex(source, i, (text) => { out += text; });
      else { if (c === "'" || c === '"' || c === '`') state = c; out += c; }
    } else {
      // Inside a string: copy as is, leave on the matching quote.
      out += c;
      if (c === '\\') { out += source[++i] ?? ''; } else if (c === state) state = 'code';
    }
  }
  // HTML comments in inline templates.
  return out.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));
}

const found = [];
for (const file of [...new Set(targets.flatMap((t) => files(join(root, t))))]) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const marked = lines.map((line) => (line.includes('// i18n: agent') ? '' : line));
  stripComments(marked.join('\n')).split('\n').forEach((line, i) => {
    if (vietnamese.test(line)) found.push(`${relative(root, file)}:${i + 1}: ${lines[i].trim()}`);
  });
}
if (found.length) {
  console.error(found.join('\n'));
  console.error(`\n${found.length} dòng còn chữ tiếng Việt chưa qua t().`);
  process.exitCode = 1;
} else if (!process.exitCode) {
  console.log('Không còn chữ tiếng Việt ngoài từ điển.');
}
