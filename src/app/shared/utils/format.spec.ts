import { fmtBytes, fmtCpu, fmtDate, fmtNumber, fmtTime } from './format';
import { setLang } from '../../i18n/translate';

interface Entry { name: string; isDirectory(): boolean }
interface NodeFs {
  readdirSync(dir: string, opts: { withFileTypes: true }): Entry[];
  readFileSync(path: string, enc: 'utf8'): string;
}

/** Every non-spec `.ts` under `dir`, except the i18n folder that defines the locales. */
function sourceFiles(fs: NodeFs, dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return path === 'src/app/i18n' ? [] : sourceFiles(fs, path);
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('fmtBytes', () => {
  it('uses MB, then GB with one decimal under 10 GB', () => {
    const mb = 1024 * 1024;
    expect(fmtBytes(0)).toBe('<1 MB');
    expect(fmtBytes(104 * mb + 300)).toBe('104 MB');
    expect(fmtBytes(1536 * mb)).toBe('1.5 GB');
    expect(fmtBytes(12 * 1024 * mb)).toBe('12 GB');
  });
});

describe('fmtCpu', () => {
  it('shows small loads with a decimal and big ones rounded', () => {
    expect(fmtCpu(0.01)).toBe('0%');
    expect(fmtCpu(0.4)).toBe('0.4%');
    expect(fmtCpu(3)).toBe('3%');
    expect(fmtCpu(182.6)).toBe('183%');
  });
});

describe('locale-aware formats', () => {
  afterEach(() => setLang('vi'));

  it('formats numbers in the chosen language', () => {
    expect(fmtNumber(1234.5, { maximumFractionDigits: 2 })).toBe('1.234,5');
    setLang('en');
    expect(fmtNumber(1234.5, { maximumFractionDigits: 2 })).toBe('1,234.5');
  });

  it('shows the same 24-hour clock in both languages', () => {
    const at = new Date(2026, 10, 5, 15, 7, 9).getTime();
    expect(fmtTime(at)).toBe('15:07');
    expect(fmtTime(at, true)).toBe('15:07:09');
    setLang('en');
    expect(fmtTime(at)).toBe('15:07');
    expect(fmtTime(at, true)).toBe('15:07:09');
  });

  it('formats dates in the chosen language', () => {
    const at = new Date(2026, 10, 5, 15, 7).getTime();
    const opts: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' };
    expect(fmtDate(at, opts)).toBe('05/11/2026');
    setLang('en');
    expect(fmtDate(at, opts)).toBe('11/05/2026');
  });
});

describe('hard-coded locales', () => {
  it('leaves no vi-VN outside i18n and specs', async () => {
    // Vitest runs in Node; the module name is a variable so the browser bundle does not try to resolve it.
    const name = 'node:fs';
    const fs = (await import(/* @vite-ignore */ name)) as NodeFs;
    const sources = sourceFiles(fs, 'src/app');
    expect(sources.length).toBeGreaterThan(50);
    const hits = sources.filter((path) => fs.readFileSync(path, 'utf8').includes(`'vi-${'VN'}'`));
    expect(hits).toEqual([]);
  });
});
