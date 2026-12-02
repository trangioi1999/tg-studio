import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { BackdropService } from './backdrop.service';
import { UiService } from './ui.service';

const GIF = new Uint8Array([...'GIF89a'].map(c => c.charCodeAt(0)).concat([0, 0x2c, 1, 0, 0x2c, 2]));
const gifFile = () => new File([GIF], 'loop.gif', { type: 'image/gif' });

describe('BackdropService', () => {
  let backend: MockBackend;
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('matchMedia', vi.fn(() => Object.assign(new EventTarget(), { matches: false })));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    localStorage.clear();
    delete document.documentElement.dataset['backdrop'];
  });
  const start = () => { const s = TestBed.inject(BackdropService); TestBed.tick(); return s; };

  it('is off by default and turns the panes see-through when a preset is picked', () => {
    const s = start();
    expect(document.documentElement.dataset['backdrop']).toBeUndefined();
    s.choice.set('preset:ember');
    s.clear.set(40);
    TestBed.tick();
    expect(document.documentElement.dataset['backdrop']).toBe('');
    expect(document.documentElement.style.getPropertyValue('--bd-solid')).toBe('60%');
    expect(JSON.parse(localStorage.getItem('tg.backdrop')!)).toMatchObject({ choice: 'preset:ember', clear: 40 });
  });

  it('drops stored values it does not know', () => {
    localStorage.setItem('tg.backdrop', JSON.stringify({ choice: 'file:../../etc/passwd', blur: 999, dim: -4, scope: 'x' }));
    const s = start();
    expect(s.choice()).toBe('none');
    expect([s.blur(), s.dim(), s.scope()]).toEqual([24, 0, 'app']);
  });

  it('shows only on the welcome screen when asked', () => {
    const s = start();
    s.choice.set('preset:tide');
    s.scope.set('home');
    TestBed.tick();
    expect(s.visible()).toBe(true);
    TestBed.inject(UiService).screen.set('settings');
    expect(s.visible()).toBe(false);
    TestBed.inject(UiService).screen.set('chat');
    expect(s.visible()).toBe(true);
    s.scope.set('app');
    TestBed.inject(UiService).screen.set('settings');
    expect(s.visible()).toBe(true);
  });

  it('saves a picked image, selects it, and falls back to none when it is removed', async () => {
    const s = start();
    await s.add(gifFile());
    const [file] = s.files();
    expect(file.animated).toBe(true);
    expect(s.choice()).toBe(`file:${file.id}`);
    expect(s.url()).toBe('blob:x');
    await s.remove(file.id);
    expect(s.choice()).toBe('none');
    expect(s.files()).toEqual([]);
  });

  it('rejects files that are not images', async () => {
    const s = start();
    await expect(s.add(new File(['<svg/>'], 'x.png'))).rejects.toMatchObject({ code: 'system.backgroundNotImage' });
    expect(s.files()).toEqual([]);
  });

  it('pauses when the window loses focus or motion is off', () => {
    const s = start();
    window.dispatchEvent(new Event('focus'));
    expect(s.paused()).toBe(false);
    window.dispatchEvent(new Event('blur'));
    expect(s.paused()).toBe(true);
  });
});
