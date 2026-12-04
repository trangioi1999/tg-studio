import { setLang } from '../../i18n/translate';
import { agoText } from '../../shared/utils/format';

describe('About panel', () => {
  afterEach(() => setLang('vi'));
  it('says how long ago the update check ran', () => {
    setLang('en');
    const now = 10 * 3_600_000;
    expect(agoText(now - 10_000, now)).toBe('just now');
    expect(agoText(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(agoText(now - 3 * 3_600_000, now)).toBe('3 h ago');
  });
});
