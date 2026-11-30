import { TestBed } from '@angular/core/testing';
import { lang as currentLang, setLang, t } from '../../i18n/translate';
import { I18nService } from './i18n.service';

describe('I18nService', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    TestBed.resetTestingModule(); vi.restoreAllMocks(); localStorage.clear();
    setLang('vi'); document.documentElement.lang = 'vi';
  });
  const start = () => { const service = TestBed.inject(I18nService); TestBed.tick(); return service; };
  it('defaults to Vietnamese', () => {
    const service = start();
    expect([service.pref(), service.lang(), currentLang()]).toEqual(['vi', 'vi', 'vi']);
    expect(document.documentElement.lang).toBe('vi');
  });
  it('falls back to vi from an unknown stored value', () => {
    localStorage.setItem('tg.lang', 'fr');
    expect(start().pref()).toBe('vi');
  });
  it('restores a stored choice before the first render', () => {
    localStorage.setItem('tg.lang', 'en');
    TestBed.inject(I18nService);
    expect(t('common.save')).toBe('Save');
  });
  it('follows the system language', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
    const service = start();
    service.pref.set('system'); TestBed.tick();
    expect(service.lang()).toBe('en');
    expect(currentLang()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });
  it('reads a Vietnamese system as vi', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('vi-VN');
    const service = start();
    service.pref.set('system'); TestBed.tick();
    expect(service.lang()).toBe('vi');
  });
  it('persists the choice', () => {
    const service = start();
    service.pref.set('en'); TestBed.tick();
    expect(localStorage.getItem('tg.lang')).toBe('en');
    service.pref.set('system'); TestBed.tick();
    expect(localStorage.getItem('tg.lang')).toBe('system');
  });
});
