import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThemeService } from '../../services/app/theme.service';
import { UiService } from '../../services/app/ui.service';
import { DiagnosticsService } from '../../services/app/diagnostics.service';
import { VersionService } from '../../services/app/version.service';
import { Settings } from './settings';
import { I18nService } from '../../services/app/i18n.service';
import { setLang } from '../../i18n/translate';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AgentsService } from '../../services/agents/agents.service';
import { RunsService } from '../../services/runs/runs.service';
import { WorkspaceService } from '../../services/workspace.service';

describe('Settings · General (appearance)', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [
      { provide: UiService, useValue: { settingsTab: signal('general'), screen: signal('settings') } },
      { provide: AgentBackend, useValue: new MockBackend() },
      { provide: DiagnosticsService, useValue: {} },
      { provide: VersionService, useValue: {} },
      { provide: WorkspaceService, useValue: { folder: signal('') } },
    ] });
  });
  afterEach(() => { TestBed.resetTestingModule(); localStorage.clear(); });
  function setup() {
    const fixture = TestBed.createComponent(Settings); fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
    return { fixture, root, button, theme: TestBed.inject(ThemeService) };
  }
  it('General holds language, colour, motion and shortcuts, as on the board', () => {
    const { root, button } = setup();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('Chung');
    for (const label of ['Chế độ', 'Màu nhấn', 'Chuyển động']) expect(root.querySelector(`[role="group"][aria-label="${label}"]`)).not.toBeNull();
    for (const label of ['Theo hệ thống', 'Tối', 'Sáng', 'Đầy đủ', 'Nhẹ', 'Tắt']) expect(button(label)).toBeDefined();
    for (const label of ['Ember', 'Moss', 'Tide', 'Plum']) {
      expect(root.querySelector(`button[aria-label="${label}"]`)?.hasAttribute('aria-pressed')).toBe(true);
    }
    const groups = [...root.querySelectorAll('.st-group > h3')].map((h) => h.textContent?.trim());
    expect(groups[0]).toBe('Ngôn ngữ');
    expect(groups.at(-1)).toBe('Phím tắt');
    expect(root.textContent).toContain('Chuyển Chat / Code / Agent');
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
  });
  it('changes and persists motion', () => {
    const { button, fixture, theme } = setup();
    button('Tắt').click(); fixture.detectChanges(); TestBed.tick();
    expect(theme.motion()).toBe('off');
    expect(localStorage.getItem('tg.motion')).toBe('off');
    expect(button('Tắt').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Settings sections', () => {
  let backend: MockBackend;
  beforeEach(() => {
    localStorage.clear();
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => { TestBed.resetTestingModule(); localStorage.clear(); setLang('vi'); document.documentElement.lang = 'vi'; });
  async function open(tab: 'general' | 'budget' | 'diagnostics' | 'about') {
    await TestBed.inject(AgentsService).refresh();
    TestBed.inject(UiService).openSettings(tab);
    const fixture = TestBed.createComponent(Settings);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }
  it('shows the page title and one row of tabs in board order, Agent first by default', async () => {
    TestBed.inject(UiService).openSettings();
    const fixture = TestBed.createComponent(Settings); fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.st-page h1')?.textContent).toBe('Cài đặt');
    const tabs = [...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim());
    expect(tabs).toEqual(['Agent', 'Tài khoản', 'Kết nối', 'Mạng', 'Ngân sách và giá', 'Chung', 'Chẩn đoán', 'Giới thiệu']);
    expect(root.querySelector('[role="tablist"]')?.getAttribute('aria-orientation')).toBe('horizontal');
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('Agent');
  });
  it('arrow keys move between tabs and wrap', async () => {
    TestBed.inject(UiService).openSettings();
    const fixture = TestBed.createComponent(Settings); fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const list = root.querySelector('[role="tablist"]')!;
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); fixture.detectChanges();
    expect(TestBed.inject(UiService).settingsTab()).toBe('about');
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); fixture.detectChanges();
    expect(TestBed.inject(UiService).settingsTab()).toBe('agents');
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('tabindex')).toBe('0');
  });
  it('Ngân sách và giá holds prices and budgets only; plan limits live on Usage & cost', async () => {
    const { root } = await open('budget');
    expect(root.querySelector('#set-prices tg-price-settings')).not.toBeNull();
    expect(root.querySelector('.cost-limits, tg-usage-screen')).toBeNull();
  });
  it('Chẩn đoán lists the agents found and saves the support bundle', async () => {
    const { root } = await open('diagnostics');
    expect(root.querySelector('.set-diag')?.textContent).toContain('Agent tìm thấy');
    expect(root.querySelectorAll('.set-diag tg-agent-avatar').length).toBeGreaterThan(0);
    expect([...root.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Lưu gói chẩn đoán')).toBe(true);
  });
  it('Giới thiệu shows the version and the resource meter', async () => {
    const { root } = await open('about');
    const { version } = await backend.appVersion();
    expect(root.querySelector('.set-about')?.textContent).toContain(`v${version}`);
    expect(root.querySelector('.set-about')?.textContent).toContain('commit mock');
    expect(root.querySelector('tg-resource-meter')).not.toBeNull();
  });
  it('Giới thiệu says when a newer release is out, and why a check failed', async () => {
    const { root, fixture } = await open('about');
    const check = () => root.querySelector<HTMLButtonElement>('.set-version')!;
    backend.latestVersion = async () => ({ latest: '99.0.0', newer: true });
    check().click(); await new Promise((r) => setTimeout(r)); fixture.detectChanges();
    expect(root.querySelector('.set-about')?.textContent).toContain('có v99.0.0');
    expect(check().classList).toContain('newer');
    backend.latestVersion = () => Promise.reject(new Error('Không kết nối được GitHub để kiểm tra bản mới.'));
    check().click(); await new Promise((r) => setTimeout(r)); fixture.detectChanges();
    expect(check().title).toContain('Không kiểm tra được bản mới: Không kết nối được GitHub');
  });
  it('tab names and section titles follow the language', async () => {
    const { root, fixture } = await open('about');
    setLang('en'); fixture.detectChanges();
    expect(root.querySelector('.st-page h1')?.textContent).toBe('Settings');
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim())).toEqual(['Agents', 'Accounts', 'Connections', 'Network', 'Budget & pricing', 'General', 'Diagnostics', 'About']);
    TestBed.inject(UiService).openSettings('diagnostics'); fixture.detectChanges();
    expect(root.querySelector('.set-diag')?.textContent).toContain('Diagnostics bundle');
    TestBed.inject(UiService).openSettings('agents'); fixture.detectChanges();
    expect([...root.querySelectorAll('.st-lbl')].map((l) => l.textContent?.trim())).toEqual(['Installed agents', 'Defaults for new chats', 'Accounts', 'Network', 'Appearance']);
  });
  it('Chung offers three languages and switches at once, without recreating the screen', async () => {
    const { root, fixture } = await open('general');
    const group = root.querySelector('[role="group"][aria-label="Ngôn ngữ"]')!;
    const options = [...group.querySelectorAll('button')];
    expect(options.map((b) => b.textContent?.trim())).toEqual(['Theo hệ thống', 'Tiếng Việt', 'English']);
    expect(options.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    const section = root.querySelector('.st-group');
    options[2].click(); TestBed.tick(); fixture.detectChanges();
    expect(TestBed.inject(I18nService).pref()).toBe('en');
    expect(localStorage.getItem('tg.lang')).toBe('en');
    expect(root.querySelector('.st-group')).toBe(section);
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('General');
    expect(root.querySelector('[role="group"][aria-label="Language"] button[aria-pressed="true"]')?.textContent?.trim()).toBe('English');
  });
});
