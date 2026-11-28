import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThemeService } from '../../services/app/theme.service';
import { UiService } from '../../services/app/ui.service';
import { DiagnosticsService } from '../../services/app/diagnostics.service';
import { VersionService } from '../../services/app/version.service';
import { Settings } from './settings';

describe('Settings appearance', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [
      { provide: UiService, useValue: { settingsTab: signal('appearance') } },
      { provide: DiagnosticsService, useValue: {} },
      { provide: VersionService, useValue: {} },
    ] });
  });
  afterEach(() => { TestBed.resetTestingModule(); localStorage.clear(); });
  function setup() {
    const fixture = TestBed.createComponent(Settings); fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
    return { fixture, root, button, theme: TestBed.inject(ThemeService) };
  }
  it('puts Giao diện first with three labelled control groups and two previews', () => {
    const { root, button } = setup();
    expect(root.querySelector('[role="tab"]')?.textContent?.trim()).toBe('Giao diện');
    for (const label of ['Chế độ', 'Màu nhấn', 'Chuyển động']) expect(root.querySelector(`[role="group"][aria-label="${label}"]`)).not.toBeNull();
    for (const label of ['Theo hệ thống', 'Tối', 'Sáng', 'Đầy đủ', 'Nhẹ', 'Tắt']) expect(button(label)).toBeDefined();
    for (const label of ['Ember', 'Moss', 'Tide', 'Plum']) {
      expect(root.querySelector(`button[aria-label="${label}"]`)?.hasAttribute('aria-pressed')).toBe(true);
    }
    expect(root.querySelector('[data-theme="kiln"]')).not.toBeNull();
    expect(root.querySelector('[data-theme="bisque"]')).not.toBeNull();
  });
  it('changes light mode and the selected accent', () => {
    const { root, button, fixture, theme } = setup();
    button('Sáng').click(); fixture.detectChanges();
    expect(theme.mode()).toBe('light');
    expect(button('Sáng').getAttribute('aria-pressed')).toBe('true');
    root.querySelector<HTMLButtonElement>('[aria-label="Tide"]')!.click(); fixture.detectChanges();
    expect(theme.accent()).toBe('tide');
    expect(root.querySelector('[aria-label="Tide"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[aria-label="Ember"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('[data-theme="bisque"]')?.getAttribute('data-accent')).toBe('tide');
  });
  it('changes and persists motion', () => {
    const { button, fixture, theme } = setup();
    button('Tắt').click(); fixture.detectChanges(); TestBed.tick();
    expect(theme.motion()).toBe('off');
    expect(localStorage.getItem('tg.motion')).toBe('off');
    expect(button('Tắt').getAttribute('aria-pressed')).toBe('true');
  });
});
