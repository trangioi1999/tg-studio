import { BackdropService } from '../../services/app/backdrop.service';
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
  it('General shows language, theme and text size, the backdrop card and the shortcuts, as on the board', () => {
    const { root } = setup();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('Chung');
    expect([...root.querySelectorAll('.gn-text b')].map((b) => b.textContent)).toEqual(['Ngôn ngữ', 'Giao diện', 'Màu nhấn', 'Chuyển động', 'Cỡ chữ']);
    expect(root.querySelector('.bd-card')?.textContent).toContain('Độ đặc của khung');
    expect([...root.querySelectorAll('.bd-tile')].map((b) => b.textContent?.trim())).toEqual(['Không', 'Đồi cát', 'Sương', 'Hoàng hôn', 'Lá xô thơm', 'Biển', 'Hồng', 'Chiều tà', 'Đá phiến', 'Đêm', 'MàuMàu tự chọn', 'Ảnh của bạn…']);
    const keys = [...root.querySelectorAll('.gn-key')];
    expect(keys).toHaveLength(10);
    expect(keys[4].textContent).toContain('Chuyển Chat / Agent / Code');
    expect(keys[4].querySelectorAll('.kbd')).toHaveLength(2);
  });
  it('picks an accent, turns motion off and takes a plain colour as the background', () => {
    const { root, button, fixture, theme } = setup();
    root.querySelector<HTMLButtonElement>('.gn-swatch[data-swatch="moss"]')!.click(); fixture.detectChanges();
    expect(theme.accent()).toBe('moss');
    button('Tắt').click(); fixture.detectChanges(); TestBed.tick();
    expect(theme.motion()).toBe('off');
    expect(document.documentElement.dataset['motion']).toBe('off');
    const color = root.querySelector<HTMLInputElement>('input[type=color]')!;
    color.value = '#336699';
    color.dispatchEvent(new Event('input')); fixture.detectChanges();
    const bd = TestBed.inject(BackdropService);
    expect(bd.choice()).toBe('color:#336699');
    expect(bd.visible()).toBe(true);
    theme.motion.set('full'); theme.accent.set('amber'); bd.choice.set('none'); TestBed.tick();
  });
  it('changes the theme and the text size, and keeps them', () => {
    const { button, fixture, theme } = setup();
    button('Tối').click(); fixture.detectChanges();
    expect(theme.mode()).toBe('dark');
    expect(button('Tối').getAttribute('aria-pressed')).toBe('true');
    button('Lớn').click(); fixture.detectChanges(); TestBed.tick();
    expect(theme.textSize()).toBe('large');
    expect(document.documentElement.dataset['textSize']).toBe('large');
    expect(localStorage.getItem('tg.textSize')).toBe('large');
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
    expect(tabs).toEqual(['Agent', 'Tài khoản', 'Proxy', 'Kết nối', 'Mạng', 'Ngân sách và giá', 'Chung', 'Chẩn đoán', 'Giới thiệu']);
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
    const panel = root.querySelector('tg-diagnostics-panel')!;
    expect(panel.textContent).toContain('Agent tìm thấy');
    expect(panel.querySelectorAll('.dg-agent tg-agent-avatar').length).toBeGreaterThan(0);
    expect(panel.querySelectorAll('.dg-pathrow').length).toBeGreaterThan(0);
    expect(panel.querySelectorAll('.dg-check input').length).toBe(5);
    expect(panel.querySelectorAll('.dg-check input:checked').length).toBe(4);
    expect([...panel.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Lưu gói…')).toBe(true);
  });
  it('Giới thiệu shows the version, links and resources per run', async () => {
    const { root } = await open('about');
    const { version } = await backend.appVersion();
    expect(root.querySelector('.set-about')?.textContent).toContain(`v${version}`);
    expect(root.querySelector('.abt-name .mono')?.textContent).toContain('mock');
    expect([...root.querySelectorAll('.abt-links .link')].map((b) => b.textContent?.trim())).toEqual(['Hướng dẫn sử dụng', `Có gì mới ở ${version.split('.').slice(0, 2).join('.')}`, 'Báo lỗi']);
    expect(root.querySelectorAll('.abt-proc').length).toBeGreaterThan(0);
    expect(root.querySelector('.abt-totals')?.textContent).toContain('CPU');
  });
  it('Giới thiệu says when a newer release is out, and why a check failed', async () => {
    const { root, fixture } = await open('about');
    const check = () => root.querySelector<HTMLButtonElement>('.set-version')!;
    backend.latestVersion = async () => ({ latest: '99.0.0', newer: true });
    check().click(); await new Promise((r) => setTimeout(r)); fixture.detectChanges();
    expect(root.querySelector('.abt-update')?.textContent).toContain('Đã có v99.0.0.');
    expect(check().classList).toContain('newer');
    backend.latestVersion = () => Promise.reject(new Error('Không kết nối được GitHub để kiểm tra bản mới.'));
    check().click(); await new Promise((r) => setTimeout(r)); fixture.detectChanges();
    expect(check().title).toContain('Không kiểm tra được bản mới: Không kết nối được GitHub');
  });
  it('tab names and section titles follow the language', async () => {
    const { root, fixture } = await open('about');
    setLang('en'); fixture.detectChanges();
    expect(root.querySelector('.st-page h1')?.textContent).toBe('Settings');
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim())).toEqual(['Agents', 'Accounts', 'Proxies', 'Connections', 'Network', 'Budget & pricing', 'General', 'Diagnostics', 'About']);
    TestBed.inject(UiService).openSettings('diagnostics'); fixture.detectChanges();
    expect(root.querySelector('tg-diagnostics-panel')?.textContent).toContain('Support bundle');
    TestBed.inject(UiService).openSettings('agents'); fixture.detectChanges();
    expect([...root.querySelectorAll('.st-lbl')].map((l) => l.textContent?.trim())).toEqual(['Installed agents', 'Defaults for new chats', 'Accounts', 'Network', 'Appearance']);
  });
  it('Chung offers three languages and switches at once, without recreating the screen', async () => {
    const { root, fixture } = await open('general');
    const group = root.querySelector('[role="group"][aria-label="Ngôn ngữ"]')!;
    const options = [...group.querySelectorAll('button')];
    expect(options.map((b) => b.textContent?.trim())).toEqual(['Theo hệ thống', 'English', 'Tiếng Việt']);
    expect(options.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
    const section = root.querySelector('.gn-grid');
    options[1].click(); TestBed.tick(); fixture.detectChanges();
    expect(TestBed.inject(I18nService).pref()).toBe('en');
    expect(localStorage.getItem('tg.lang')).toBe('en');
    expect(root.querySelector('.gn-grid')).toBe(section);
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('General');
    expect(root.querySelector('[role="group"][aria-label="Language"] button[aria-pressed="true"]')?.textContent?.trim()).toBe('English');
  });
});
