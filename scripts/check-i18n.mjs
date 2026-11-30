// Finds UI text not yet behind t(): every line of src/app/**/*.ts (or of the folders/files given)
// that still holds a Vietnamese letter outside comments.
//   npm run check:i18n                         whole app
//   npm run check:i18n -- src/app/features/x   only those folders or files
// Skipped: *.spec.ts, src/app/i18n/**, src/app/core/mock/**, and lines marked `// i18n: agent`
// (text sent to agents stays Vietnamese).
// Always also checks the core's error codes: every `app_err!("code"` in src-tauri/src has a key
// `err.<code>` in src/app/i18n/vi/errors-*.ts, and every such key is still used by some code.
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
// Error codes of the Rust core against the error dictionaries.
const rustFiles = (dir) => readdirSync(dir).sort().flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? rustFiles(path) : path.endsWith('.rs') ? [path] : [];
});
const codes = new Map();
// error.rs holds the macro, its example and its tests: no code in use there.
for (const file of rustFiles(join(root, 'src-tauri/src')).filter((f) => !f.endsWith(`${sep}error.rs`))) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/app_err!\(\s*"([^"]+)"/g)) {
      if (!codes.has(m[1])) codes.set(m[1], `${relative(root, file)}:${i + 1}`);
    }
  });
}
const dictDir = join(root, 'src/app/i18n/vi');
const keys = new Map();
for (const name of readdirSync(dictDir).sort().filter((n) => /^errors-.*\.ts$/.test(n))) {
  readFileSync(join(dictDir, name), 'utf8').split('\n').forEach((line, i) => {
    const m = /^\s*'err\.([^']+)'\s*:/.exec(line);
    if (m) keys.set(m[1], `src/app/i18n/vi/${name}:${i + 1}`);
  });
}
for (const [code, where] of codes) if (!keys.has(code)) found.push(`${where}: mã lỗi ${code} chưa có khoá err.${code}`);
for (const [code, where] of keys) if (!codes.has(code)) found.push(`${where}: khoá err.${code} không còn mã lỗi nào dùng`);

if (found.length) {
  console.error(found.join('\n'));
  console.error(`\n${found.length} dòng còn chữ tiếng Việt chưa qua t(), hoặc mã lỗi lệch từ điển.`);
  process.exitCode = 1;
} else if (!process.exitCode) {
  console.log('Không còn chữ tiếng Việt ngoài từ điển.');
}
