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

describe('Settings appearance', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [
      { provide: UiService, useValue: { settingsTab: signal('appearance'), screen: signal('settings') } },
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
  it('shows Giao diện with three labelled control groups and two previews', () => {
    const { root, button } = setup();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('Giao diện');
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

describe('Settings sections', () => {
  let backend: MockBackend;
  beforeEach(() => {
    localStorage.clear();
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => { TestBed.resetTestingModule(); localStorage.clear(); setLang('vi'); document.documentElement.lang = 'vi'; });
  async function open(tab: 'general' | 'usage' | 'about') {
    await TestBed.inject(AgentsService).refresh();
    TestBed.inject(UiService).openSettings(tab);
    const fixture = TestBed.createComponent(Settings);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }
  it('lists its sections vertically, Chung first by default', async () => {
    TestBed.inject(UiService).openSettings();
    const fixture = TestBed.createComponent(Settings); fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const tabs = [...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim());
    expect(tabs).toEqual(['Chung', 'Giao diện', 'Dự án', 'Agent', 'Tài khoản', 'Kết nối', 'Mạng', 'Sử dụng', 'Giới thiệu']);
    expect(root.querySelector('[role="tablist"]')?.getAttribute('aria-orientation')).toBe('vertical');
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('Chung');
    expect(root.querySelector('[role="group"][aria-label="Ngôn ngữ"]')?.textContent).toContain('Tiếng Việt');
  });
  it('Dự án holds the open project hooks, or asks to open a folder', async () => {
    TestBed.inject(UiService).openSettings('project');
    const fixture = TestBed.createComponent(Settings); fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const ws = TestBed.inject(WorkspaceService);
    if (ws.folder()) expect(root.querySelector('tg-project-settings form[aria-label="Thiết lập dự án"]')).not.toBeNull();
    else expect(root.textContent).toContain('Mở một thư mục dự án trước.');
  });
  it('Sử dụng shows plan limits, the cost ledger, then prices and budgets', async () => {
    const { root } = await open('usage');
    expect(root.querySelector('.cost-limits')?.textContent).toContain('Hạn mức gói');
    expect(root.querySelector('.set-usage')?.textContent).toContain('Chi phí');
    expect(root.querySelector('#set-prices tg-price-settings')).not.toBeNull();
  });
  it('Sử dụng says a known source has no number yet, and reads again when asked', async () => {
    backend.accountLimits = async () => [];
    let claudeCalls = 0;
    backend.refreshClaudeLimits = async () => { claudeCalls += 1; return null; };
    const { root, fixture } = await open('usage');
    expect(root.querySelector('.cost-limits')?.textContent).toContain('chưa có số');
    const before = claudeCalls;
    [...root.querySelectorAll<HTMLButtonElement>('.cost-limits button')].find((b) => b.textContent?.includes('Cập nhật'))!.click();
    await new Promise((r) => setTimeout(r)); fixture.detectChanges();
    expect(claudeCalls).toBe(before + 1);
  });
  it('Giới thiệu shows the version, the resource meter and the diagnostics report', async () => {
    const { root } = await open('about');
    const { version } = await backend.appVersion();
    expect(root.querySelector('.set-about')?.textContent).toContain(`v${version}`);
    expect(root.querySelector('.set-about')?.textContent).toContain('commit mock');
    expect(root.querySelector('tg-resource-meter')).not.toBeNull();
    expect([...root.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Lưu gói chẩn đoán')).toBe(true);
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
  it('section titles and plan limits follow the language', async () => {
    backend.accountLimits = async () => [];
    const { root, fixture } = await open('usage');
    expect(root.querySelector('.cost-limits h2')?.textContent).toBe('Hạn mức gói');
    expect(root.querySelector('#set-usage-h')?.textContent).toBe('Chi phí');
    setLang('en'); fixture.detectChanges();
    expect(root.querySelector('.cost-limits h2')?.textContent).toBe('Plan limits');
    expect(root.querySelector('.cost-limits')?.textContent).toContain('no number yet');
    expect(root.querySelector('#set-usage-h')?.textContent).toBe('Cost');
    expect(root.querySelector('#set-budget-h')?.textContent).toBe('Budget');
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim())).toEqual(['General', 'Appearance', 'Project', 'Agents', 'Accounts', 'Connections', 'Network', 'Usage', 'About']);
    TestBed.inject(UiService).openSettings('about'); fixture.detectChanges();
    expect(root.querySelector('#set-diag-h')?.textContent).toBe('Diagnostics bundle');
    TestBed.inject(UiService).openSettings('appearance'); fixture.detectChanges();
    expect(root.querySelector('.set-pane h2')?.textContent).toBe('Mode');
  });
  it('Chung offers three languages and switches at once, without recreating the screen', async () => {
    const { root, fixture } = await open('general');
    const group = root.querySelector('[role="group"][aria-label="Ngôn ngữ"]')!;
    const options = [...group.querySelectorAll('button')];
    expect(options.map((b) => b.textContent?.trim())).toEqual(['Theo hệ thống', 'Tiếng Việt', 'English']);
    expect(options.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    const section = root.querySelector('section[aria-label="Chung"]');
    options[2].click(); TestBed.tick(); fixture.detectChanges();
    expect(TestBed.inject(I18nService).pref()).toBe('en');
    expect(localStorage.getItem('tg.lang')).toBe('en');
    expect(root.querySelector('section[aria-label="General"]')).toBe(section);
    expect(root.querySelector('.set-pane h2')?.textContent).toBe('Language');
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('General');
    expect(root.querySelector('[role="group"][aria-label="Language"] button[aria-pressed="true"]')?.textContent?.trim()).toBe('English');
  });
});
