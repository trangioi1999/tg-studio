import { TestBed } from '@angular/core/testing';
import { ThemeService } from '../../services/app/theme.service';
import { editorTheme, MonacoApi, MonacoThemeService } from './monaco';

describe('Monaco theme', () => {
  afterEach(() => { TestBed.resetTestingModule(); localStorage.clear(); });
  it('reads editor and syntax colours from tokens', () => {
    const theme = editorTheme((name) => name === '--bg' ? '#fafafa' : '#123456', 'vs');
    expect(theme.base).toBe('vs');
    expect(theme.colors['editor.background']).toBe('#fafafa');
    expect(theme.rules.find((r) => r.token === 'keyword')?.foreground).toBe('123456');
  });
  it('converts oklch syntax colours into six hexadecimal digits', () => {
    const context = { clearRect: vi.fn(), fillRect: vi.fn(), fillStyle: '', getImageData: () => ({ data: [118, 53, 140, 255] }) };
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    try {
      const theme = editorTheme(() => 'oklch(50% 0.14 350)', 'vs');
      expect(theme.rules.find((r) => r.token === 'keyword')?.foreground).toBe('76358c');
      expect(context.fillStyle).toBe('oklch(50% 0.14 350)');
    } finally { canvas.mockRestore(); }
  });
  it('updates an already loaded editor when mode or accent changes', () => {
    const api = { editor: { defineTheme: vi.fn(), setTheme: vi.fn() } };
    const theme = TestBed.inject(ThemeService);
    theme.mode.set('dark');
    const service = TestBed.inject(MonacoThemeService);
    service.bind(api as unknown as MonacoApi); TestBed.tick();
    expect(api.editor.defineTheme).toHaveBeenCalledWith('tg-dark', expect.objectContaining({ base: 'vs-dark' }));
    expect(api.editor.defineTheme).toHaveBeenCalledWith('tg-light', expect.objectContaining({ base: 'vs' }));
    theme.mode.set('light'); TestBed.tick();
    expect(api.editor.setTheme).toHaveBeenLastCalledWith('tg-light');
    api.editor.defineTheme.mockClear();
    theme.accent.set('tide'); TestBed.tick();
    expect(api.editor.defineTheme).toHaveBeenCalled();
    theme.mode.set('dark'); TestBed.tick();
    expect(api.editor.setTheme).toHaveBeenLastCalledWith('tg-dark');
  });
});
