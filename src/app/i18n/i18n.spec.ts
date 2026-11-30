import { en, enRegions } from './en';
import { vi as viDict, viRegions } from './vi';
import { lang, locale, setLang, t, tryT, type I18nKey } from './translate';

/** Parameter names of a message, `{n, plural, …}` counted once as `n`. */
function params(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  for (let i = 0; i < message.length; i++) {
    const c = message[i];
    if (c === '{') {
      if (depth === 0) {
        const name = /^\{\s*(\w+)\s*[,}]/.exec(message.slice(i));
        if (name) names.add(name[1]);
      }
      depth++;
    } else if (c === '}') depth--;
  }
  return [...names].sort();
}

describe('i18n dictionaries', () => {
  it('vi and en have the same keys, none empty', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(viDict).sort());
    for (const [key, value] of [...Object.entries(viDict), ...Object.entries(en)]) {
      expect(value.trim(), key).not.toBe('');
    }
  });
  it('each region of vi has its en twin with the same keys', () => {
    expect(Object.keys(enRegions).sort()).toEqual(Object.keys(viRegions).sort());
    for (const [name, region] of Object.entries(viRegions)) {
      expect(Object.keys(enRegions[name as keyof typeof enRegions]).sort(), name).toEqual(Object.keys(region).sort());
    }
  });
  it('no key is defined in two regions', () => {
    const seen = new Map<string, string>();
    for (const [name, region] of Object.entries(viRegions)) {
      for (const key of Object.keys(region)) {
        expect(seen.get(key), `${key} in ${name}`).toBeUndefined();
        seen.set(key, name);
      }
    }
  });
  it('vi and en use the same parameters for every key', () => {
    for (const key of Object.keys(viDict) as I18nKey[]) {
      expect(params(en[key]), key).toEqual(params(viDict[key]));
    }
  });
});

describe('t', () => {
  afterEach(() => setLang('vi'));
  it('follows the current language', () => {
    expect(lang()).toBe('vi');
    expect(t('common.save')).toBe('Lưu');
    expect(locale()).toBe('vi-VN');
    setLang('en');
    expect(t('common.save')).toBe('Save');
    expect(locale()).toBe('en-US');
  });
  it('fills parameters and English plurals', () => {
    setLang('en');
    expect(t('common.files', { n: 1 })).toBe('1 file');
    expect(t('common.files', { n: 1200 })).toBe('1,200 files');
    setLang('vi');
    expect(t('common.files', { n: 1200 })).toBe('1.200 tệp');
  });
  it('returns the key for an unknown key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(t('khong.co' as I18nKey)).toBe('khong.co');
    warn.mockRestore();
  });
  it('tryT returns null when there is no such key', () => {
    expect(tryT('err.khong.co')).toBeNull();
    expect(tryT('common.save')).toBe('Lưu');
  });
});
