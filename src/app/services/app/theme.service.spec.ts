import { TestBed } from '@angular/core/testing';
import { ThemeService } from './theme.service';

describe('ThemeService', () => {
  let media: EventTarget & { matches: boolean };
  beforeEach(() => {
    localStorage.clear();
    media = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', vi.fn(() => media));
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.unstubAllGlobals(); localStorage.clear(); });
  const start = () => { const service = TestBed.inject(ThemeService); TestBed.tick(); return service; };
  it('applies the defaults', () => {
    start();
    expect(document.documentElement.dataset).toMatchObject({ theme: 'kiln', accent: 'ember', motion: 'full' });
  });
  it('persists and applies light mode', () => {
    const service = start(); service.mode.set('light'); TestBed.tick();
    expect(document.documentElement.dataset['theme']).toBe('bisque');
    expect(localStorage.getItem('tg.theme')).toBe('light');
  });
  it('persists accent and motion', () => {
    const service = start(); service.accent.set('tide'); service.motion.set('off'); TestBed.tick();
    expect(document.documentElement.dataset).toMatchObject({ accent: 'tide', motion: 'off' });
    expect(localStorage.getItem('tg.accent')).toBe('tide');
    expect(localStorage.getItem('tg.motion')).toBe('off');
  });
  it('falls back from invalid stored values', () => {
    for (const key of ['theme', 'accent', 'motion']) localStorage.setItem(`tg.${key}`, 'purple');
    const service = start();
    expect([service.mode(), service.accent(), service.motion()]).toEqual(['dark', 'ember', 'full']);
  });
  it('restores valid preferences', () => {
    localStorage.setItem('tg.theme', 'light'); localStorage.setItem('tg.accent', 'plum'); localStorage.setItem('tg.motion', 'light');
    const service = start();
    expect([service.mode(), service.accent(), service.motion()]).toEqual(['light', 'plum', 'light']);
  });
  it('follows the system while open', () => {
    const service = start(); service.mode.set('system'); TestBed.tick();
    media.matches = true; media.dispatchEvent(new Event('change')); TestBed.tick();
    expect(service.resolved()).toBe('bisque');
    expect(document.documentElement.dataset['theme']).toBe('bisque');
    media.matches = false; media.dispatchEvent(new Event('change')); TestBed.tick();
    expect(service.resolved()).toBe('kiln');
  });
  it('removes the system listener when destroyed', () => {
    const remove = vi.spyOn(media, 'removeEventListener'); start(); TestBed.resetTestingModule();
    expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
  });
});
