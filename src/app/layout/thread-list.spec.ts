import { fleetOf, threadSub } from './thread-list';
import { ConsoleLine } from '../features/chat/conversation/describe-line';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Run } from '../services/runs/run';
import { RunsService } from '../services/runs/runs.service';
import { Thread, ThreadsService } from '../services/runs/threads.service';
import { QuickOpenService } from '../services/app/quick-open.service';
import { UiService } from '../services/app/ui.service';
import { WorkspaceService } from '../services/workspace.service';
import { KEYS } from '../shared/utils/keys';
import { ThreadList } from './thread-list';
import { setLang } from '../i18n/translate';
import { AgentBackend } from '../core/backend';
import { MockBackend } from '../core/mock/mock-backend';

const run = (id: string, over: Partial<Run> = {}): Run => ({
  id, agent: 'claude', prompt: 'Sửa giao diện', cwd: '/a', startedAt: 1, endedAt: null,
  status: 'running', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: id, project: '/a',
  scope: null, waits: [], plan: [], progress: null, ...over,
});

const ask = [{}] as Run['permissions'];

function render(opts: { runs?: Run[]; collapsed?: boolean; threads?: Thread[] } = {}) {
  const runs = signal(opts.runs ?? []);
  const screen = signal('chat');
  const sidebarCollapsed = signal(opts.collapsed ?? false);
  const ui = { sidebarCollapsed, screen, openRun: vi.fn(), closePeek: vi.fn(), showChat: vi.fn(), toggleSidebar: vi.fn(), setView: vi.fn(), openProject: vi.fn(), openSettings: vi.fn(), agentWindow: signal(null), sideOpen: signal(false), sessionsOpen: signal(false) };
  TestBed.configureTestingModule({ providers: [
    { provide: AgentBackend, useValue: new MockBackend() },
    { provide: RunsService, useValue: { runs } },
    { provide: ThreadsService, useValue: { selectedId: signal(null), projects: signal(opts.threads ? [{ root: '/a', name: 'a', scopes: [], threads: opts.threads }] : []) } },
    { provide: WorkspaceService, useValue: { folder: signal('/a'), repo: signal({ root: '/a', name: 'a', branch: 'main' }), pickFolder: vi.fn() } },
    { provide: UiService, useValue: ui },
  ] });
  const fixture = TestBed.createComponent(ThreadList);
  fixture.detectChanges();
  return { fixture, runs, ui, screen, el: fixture.nativeElement as HTMLElement };
}

describe('ThreadList · khung sidebar', () => {
  it('xếp Trò chuyện mới, Tìm kiếm (⌘K), Sử dụng và chi phí, Cài đặt rồi Dự án (board Sidebar)', () => {
    const { el } = render();
    const text = el.textContent!;
    const at = (s: string) => text.indexOf(s);
    expect(at('Trò chuyện mới')).toBeGreaterThanOrEqual(0);
    expect(at('Trò chuyện mới')).toBeLessThan(at('Tìm kiếm'));
    expect(at('Tìm kiếm')).toBeLessThan(at('Sử dụng và chi phí'));
    expect(at('Sử dụng và chi phí')).toBeLessThan(at('Cài đặt'));
    expect(at('Cài đặt')).toBeLessThan(at('Dự án'));
    expect(text).not.toContain('Bảng agent');
    const search = [...el.querySelectorAll<HTMLButtonElement>('.sb-nav')].find((b) => b.textContent!.includes('Tìm kiếm'))!;
    expect(search.textContent).toContain(KEYS.search);
  });

  it('Sử dụng và chi phí và Cài đặt mở màn của chúng; bấm lại thì về chat', () => {
    const { el, screen, fixture } = render();
    const nav = (s: string) => [...el.querySelectorAll<HTMLButtonElement>('.sb-nav')].find((b) => b.textContent!.includes(s))!;
    nav('Sử dụng và chi phí').click(); fixture.detectChanges();
    expect(screen()).toBe('usage');
    expect(nav('Sử dụng và chi phí').getAttribute('aria-current')).toBe('page');
    nav('Cài đặt').click();
    expect(screen()).toBe('settings');
    nav('Cài đặt').click();
    expect(screen()).toBe('chat');
  });

  it('mỗi dự án có nút mở trang thiết lập của nó', () => {
    const { el, ui } = render({ threads: [] });
    el.querySelector<HTMLButtonElement>('[aria-label="Thiết lập dự án a"]')!.click();
    expect(ui.openProject).toHaveBeenCalledWith('/a');
  });

  it('đáy có dòng Tegi (chỉ khi có phiên sống) rồi dòng đổi nhanh tài khoản và mạng', () => {
    const { el } = render({ runs: [run('A')] });
    const foot = el.querySelector('.sb-foot')!;
    expect(foot.querySelector('.sb-fleet')).not.toBeNull();
    expect(foot.lastElementChild?.tagName.toLowerCase()).toBe('tg-quick-switch');
    expect(foot.querySelector('.qs-trigger')?.textContent).toContain('Tài khoản và mạng');
    expect(el.textContent).not.toContain('Đang chạy');
    expect(el.querySelector('.tl-screens, .tl-screen, .rn-group')).toBeNull();
  });

  it('Ctrl/⌘+1–3 chuyển Chat / Code / Agent', () => {
    const { ui } = render();
    for (const [key, view] of [['1', 'chat'], ['2', 'agents'], ['3', 'code']]) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true }));
      expect(ui.setView).toHaveBeenLastCalledWith(view);
    }
  });

  it('Ctrl/⌘+J ẩn hiện panel phải ở màn chat', () => {
    const { ui } = render();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }));
    expect(ui.sideOpen()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }));
    expect(ui.sideOpen()).toBe(false);
  });

  it('Tìm kiếm mở QuickOpen ở chế độ tất cả', () => {
    const { el } = render();
    const nav = (s: string) => [...el.querySelectorAll<HTMLButtonElement>('.sb-nav')].find((b) => b.textContent!.includes(s))!;
    nav('Tìm kiếm').click();
    expect(TestBed.inject(QuickOpenService).mode()).toBe('all');
  });

  it('dải icon (cửa sổ hẹp) vẫn có Tìm kiếm, Sử dụng và chi phí, Cài đặt bấm được', () => {
    const { el, screen } = render({ collapsed: true, runs: [run('A', { permissions: ask })] });
    const byLabel = (s: string) => el.querySelector<HTMLButtonElement>(`.rail-btn[aria-label="${s}"]`);
    for (const label of ['Tìm kiếm', 'Sử dụng và chi phí', 'Cài đặt']) {
      expect(byLabel(label)).not.toBeNull();
      expect(byLabel(label)!.disabled).toBe(false);
    }
    byLabel('Tìm kiếm')!.click();
    expect(TestBed.inject(QuickOpenService).mode()).toBe('all');
    byLabel('Cài đặt')!.click();
    expect(screen()).toBe('settings');
    byLabel('Sử dụng và chi phí')!.click();
    expect(screen()).toBe('usage');
  });
});

describe('ThreadList · trạng thái cuộc trò chuyện', () => {
  const thread = (id: string, status: Thread['status']): Thread => ({
    id, project: '/a', scope: null, title: id, agents: ['claude'], status, updatedAt: 1, latest: run(id),
  });

  it('mỗi hàng có logo, chấm trạng thái có nhãn và dòng phụ, không spinner (board Sidebar)', () => {
    const { el } = render({ threads: [thread('chạy', 'running'), thread('duyệt', 'needs_you'), thread('xong', 'waiting')] });
    const rows = [...el.querySelectorAll<HTMLElement>('.tl-thread')];
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => r.querySelector('.spin, .pill'))).toBe(false);
    expect(rows[0].querySelector('img.tl-logo')?.getAttribute('src')).toBe('agents/claude.svg');
    expect(rows[0].querySelector('.tl-dot')?.getAttribute('aria-label')).toBe('Đang chạy');
    expect(rows[0].title).toContain('Đang chạy');
    expect(rows[1].querySelector('.tl-dot')?.getAttribute('data-status')).toBe('needs_you');
    expect(rows[1].querySelector('.tl-sub')?.textContent?.trim()).toBe('Cần duyệt');
    expect(rows[2].querySelector('.tl-dot')?.getAttribute('aria-label')).toBe('Xong');
    expect(rows[2].querySelector('.tl-sub')?.textContent?.trim()).toBe('1 lượt');
  });

  it('dòng phụ nói việc đang làm, lỗi, số agent hoặc số lượt', () => {
    const line = (tone: ConsoleLine['tone'], text: string): ConsoleLine => ({ tone, text });
    const th = (status: Thread['status'], over: Partial<Run> = {}, agents: Thread['agents'] = ['claude']): Thread => ({ ...thread('x', status), agents, latest: run('x', over) });
    expect(threadSub(th('running', { lines: [line('tool', 'Sửa usage/kiro.rs'), line('text', 'ok')] }))).toBe('Sửa usage/kiro.rs');
    expect(threadSub(th('failed', { lines: [line('error', 'astro build failed\nchi tiết')] }))).toBe('astro build failed');
    expect(threadSub(th('waiting', {}, ['claude', 'codex', 'gemini']))).toBe('3 agent');
    expect(threadSub(th('ended', { perm: 'read', lines: [line('user', 'a'), line('user', 'b')] }))).toBe('Chỉ hỏi · 2 lượt');
    expect(threadSub(th('needs_you', { permissions: [{ toolCall: { title: 'npm test' } } as unknown as Run['permissions'][number]] }))).toBe('Cần duyệt · npm test');
  });
});

describe('ThreadList · song ngữ', () => {
  afterEach(() => setLang('vi'));

  it('setLang("en") đổi nhãn sidebar ngay, không tạo lại component', () => {
    const { el, fixture } = render({ runs: [run('A', { permissions: ask })] });
    expect(el.textContent).toContain('Trò chuyện mới');
    setLang('en');
    fixture.detectChanges();
    const text = el.textContent!;
    expect(text).toContain('New chat');
    expect(text).toContain('Usage & cost');
    expect(text).toContain('Settings');
    expect(text).toContain('Accounts & network');
    expect(text).not.toContain('Trò chuyện mới');
  });
});

describe('fleetOf', () => {
  const r = (over: Partial<import('../services/runs/run').Run>) => ({ id: 'a', status: 'idle', permissions: [], restored: false, ...over }) as import('../services/runs/run').Run;
  it('counts live top-level sessions only', () => {
    expect(fleetOf([
      r({ id: '1', status: 'running' }),
      r({ id: '2', status: 'running', permissions: [{}] as never }),
      r({ id: '3', status: 'idle' }),
      r({ id: '4', status: 'idle', restored: true }),
      r({ id: '5', status: 'running', parent: '1' }),
      r({ id: '1~1', status: 'running' }),
      r({ id: '6', status: 'done' }),
    ])).toEqual({ working: 1, needs: 1, idle: 1 });
  });
});
