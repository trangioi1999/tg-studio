import { fleetOf } from './thread-list';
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
  const ui = { sidebarCollapsed, screen, openRun: vi.fn(), closePeek: vi.fn(), toggleSidebar: vi.fn(), agentWindow: signal(null), sideOpen: signal(false) };
  TestBed.configureTestingModule({ providers: [
    { provide: RunsService, useValue: { runs } },
    { provide: ThreadsService, useValue: { selectedId: signal(null), projects: signal(opts.threads ? [{ root: '/a', name: 'a', scopes: [], threads: opts.threads }] : []) } },
    { provide: WorkspaceService, useValue: { folder: signal('/a'), pickFolder: vi.fn() } },
    { provide: UiService, useValue: ui },
  ] });
  const fixture = TestBed.createComponent(ThreadList);
  fixture.detectChanges();
  return { fixture, runs, ui, screen, el: fixture.nativeElement as HTMLElement };
}

describe('ThreadList · khung sidebar', () => {
  it('xếp Trò chuyện mới, Tìm kiếm (⌘K), Bảng agent rồi Dự án', () => {
    const { el } = render();
    const text = el.textContent!;
    const at = (s: string) => text.indexOf(s);
    expect(at('Trò chuyện mới')).toBeGreaterThanOrEqual(0);
    expect(at('Trò chuyện mới')).toBeLessThan(at('Tìm kiếm'));
    expect(at('Tìm kiếm')).toBeLessThan(at('Bảng agent'));
    expect(at('Bảng agent')).toBeLessThan(at('Dự án'));
    const search = [...el.querySelectorAll<HTMLButtonElement>('.sb-nav')].find((b) => b.textContent!.includes('Tìm kiếm'))!;
    expect(search.textContent).toContain(KEYS.search);
  });

  it('badge Bảng agent đếm yêu cầu duyệt trên mọi run, ẩn khi 0', () => {
    const { el, fixture, runs } = render({ runs: [run('A', { permissions: ask }), run('B', { project: '/b', permissions: [...ask, ...ask] }), run('C')] });
    const board = () => [...el.querySelectorAll<HTMLButtonElement>('.sb-nav')].find((b) => b.textContent!.includes('Bảng agent'))!;
    expect(board().querySelector('.sb-count')?.textContent?.trim()).toBe('3');
    runs.set([run('C')]);
    fixture.detectChanges();
    expect(board().querySelector('.sb-count')).toBeNull();
  });

  it('dự án đang mở không còn nút bánh răng thiết lập dự án (đã chuyển vào Cài đặt › Dự án)', () => {
    const { el } = render({ threads: [] });
    expect(el.querySelector('[aria-label^="Thiết lập dự án"]')).toBeNull();
    expect(el.querySelector('tg-project-settings')).toBeNull();
  });

  it('đáy có dòng Tegi (chỉ khi có phiên sống) rồi nút Cài đặt; không còn Đang chạy hay dải màn hình cũ', () => {
    const { el, screen } = render({ runs: [run('A')] });
    const foot = el.querySelector('.sb-foot')!;
    const buttons = [...foot.querySelectorAll('button')].filter((b) => !b.classList.contains('sb-fleet'));
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toContain('Cài đặt');
    buttons[0].click();
    expect(screen()).toBe('settings');
    expect(el.textContent).not.toContain('Đang chạy');
    expect(el.querySelector('.tl-screens, .tl-screen, .rn-group')).toBeNull();
  });

  it('Tìm kiếm mở QuickOpen ở chế độ tất cả; Bảng agent mở bảng', () => {
    const { el, screen } = render();
    const nav = (s: string) => [...el.querySelectorAll<HTMLButtonElement>('.sb-nav')].find((b) => b.textContent!.includes(s))!;
    nav('Tìm kiếm').click();
    expect(TestBed.inject(QuickOpenService).mode()).toBe('all');
    nav('Bảng agent').click();
    expect(screen()).toBe('mission');
  });

  it('dải icon (cửa sổ hẹp) vẫn có Tìm kiếm, Bảng agent, Cài đặt bấm được', () => {
    const { el, screen } = render({ collapsed: true, runs: [run('A', { permissions: ask })] });
    const byLabel = (s: string) => el.querySelector<HTMLButtonElement>(`.rail-btn[aria-label="${s}"]`);
    for (const label of ['Tìm kiếm', 'Bảng agent', 'Cài đặt']) {
      expect(byLabel(label)).not.toBeNull();
      expect(byLabel(label)!.disabled).toBe(false);
    }
    expect(byLabel('Bảng agent')!.querySelector('.dot-badge')?.textContent?.trim()).toBe('1');
    byLabel('Tìm kiếm')!.click();
    expect(TestBed.inject(QuickOpenService).mode()).toBe('all');
    byLabel('Cài đặt')!.click();
    expect(screen()).toBe('settings');
    byLabel('Bảng agent')!.click();
    expect(screen()).toBe('mission');
  });
});

describe('ThreadList · trạng thái cuộc trò chuyện', () => {
  const thread = (id: string, status: Thread['status']): Thread => ({
    id, project: '/a', scope: null, title: id, agents: ['claude'], status, updatedAt: 1, latest: run(id),
  });

  it('đang chạy là chấm, chờ duyệt là chấm kèm chữ, không spinner', () => {
    const { el } = render({ threads: [thread('chạy', 'running'), thread('duyệt', 'needs_you'), thread('xong', 'waiting')] });
    const rows = [...el.querySelectorAll<HTMLElement>('.tl-thread')];
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => r.querySelector('.spin'))).toBe(false);
    expect(rows[0].querySelector('.pill')).toBeNull();
    expect(rows[0].querySelector('.tl-dot')?.getAttribute('aria-label')).toBe('Đang chạy');
    expect(rows[0].title).toContain('Đang chạy');
    expect(rows[1].querySelector('.pill')).toBeNull();
    expect(rows[1].querySelector('.tl-status')?.textContent?.trim()).toBe('Chờ duyệt');
    expect(rows[1].querySelector('.tl-dot')?.getAttribute('data-status')).toBe('needs_you');
    expect(rows[2].querySelector('.pill')?.textContent).toContain('Xong');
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
    expect(text).toContain('Agent board');
    expect(text).toContain('Settings');
    expect(text).not.toContain('Trò chuyện mới');
    expect(el.querySelector('.sb-count')?.getAttribute('aria-label')).toBe('1 request awaiting approval');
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
