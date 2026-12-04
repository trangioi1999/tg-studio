import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { PermissionRequest } from '../../core/protocol';
import { RunsService } from '../../services/runs/runs.service';
import { Run } from '../../services/runs/run';
import { UiService } from '../../services/app/ui.service';
import { AgentBoard } from './agent-board';
import { setLang } from '../../i18n/translate';

const permission: PermissionRequest = { requestId: 'p', toolCall: { title: 'Chạy kiểm tra' }, rule: null,
  options: [{ kind: 'allow_always', optionId: 'unsafe', name: 'Luôn cho phép' },
    { kind: 'allow_once', optionId: 'yes', name: 'Cho phép' }, { kind: 'reject_once', optionId: 'no', name: 'Từ chối' }] };
const run = (over: Partial<Run> = {}): Run => ({ id: 'r', agent: 'claude', prompt: 'Viết kiểm tra', cwd: '/repo', project: '/repo', thread: 'r',
  startedAt: Date.now() - 10_000, endedAt: null, status: 'running', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, scope: null, waits: [], plan: [], progress: null, ...over });
async function setup(list: Run[] = []) {
  const backend = new MockBackend();
  vi.spyOn(backend, 'listRuns').mockResolvedValue([]);
  vi.spyOn(backend, 'onEvent').mockResolvedValue(() => {});
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  const runs = TestBed.inject(RunsService);
  await new Promise(r => setTimeout(r));
  runs.runs.set(list);
  const respond = vi.spyOn(runs, 'respondPermission').mockResolvedValue();
  const open = vi.spyOn(TestBed.inject(UiService), 'openAgentWindow');
  const fixture = TestBed.createComponent(AgentBoard);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { runs, respond, open, fixture, el };
}
function button(el: HTMLElement, label: string): HTMLButtonElement {
  return [...el.querySelectorAll('button')].find(b => b.textContent?.includes(label))!;
}

describe('Bảng agent', () => {
  afterEach(() => setLang('vi'));
  it('follows the language: title and the four columns', async () => {
    const { el, fixture } = await setup([run()]);
    const heads = () => [...el.querySelectorAll('.ab-col-head')].map((h) => h.textContent!.replace(/\s+/g, ''));
    expect(heads()).toEqual(['Đangchạy1', 'Cầnbạn0', 'Xong0', 'Lỗi0']);
    setLang('en'); fixture.detectChanges();
    expect(el.querySelector('h1')?.textContent).toContain('Agents');
    expect(heads()).toEqual(['Running1', 'Needsyou0', 'Done0', 'Failed0']);
  });
  it("shows today's numbers, a sub-agent's parent and the failure line", async () => {
    const { el } = await setup([run({ permissions: [permission], usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 20, costUsd: 0.5, source: 'reported', cumulative: true } }),
      run({ id: 'child', parent: 'r', agent: 'codex', status: 'failed', endedAt: Date.now(), lines: [{ tone: 'text', text: 'Một\nHai' }] })]);
    const stats = Object.fromEntries([...el.querySelectorAll('.ab-stats > div')].map(d => [d.querySelector('dt')!.textContent, d.querySelector('dd')!.textContent]));
    expect(stats).toMatchObject({ 'cần bạn': '1', 'token hôm nay': '120' });
    expect(stats['chi hôm nay']).toContain('0.50');
    expect(el.querySelector('.ab-card[data-col="failed"] .ab-detail')?.textContent).toBe('Hai');
    expect(el.querySelector('.ab-card[data-col="needs_you"] .ab-ask')?.textContent).toBe('Chạy kiểm tra');
  });
  it('shows the newest five finished cards until asked for the rest', async () => {
    const done = Array.from({ length: 8 }, (_, i) => run({ id: `d${i}`, thread: `d${i}`, status: 'done', endedAt: Date.now() - i * 1000, startedAt: Date.now() - 60_000 - i * 1000 }));
    const { el, fixture } = await setup(done);
    const shown = () => el.querySelectorAll('.ab-card[data-col="done"]').length;
    expect(el.querySelector('.ab-col-head .ab-n')).toBeTruthy();
    expect(shown()).toBe(5);
    button(el, 'Xem thêm 3').click(); fixture.detectChanges();
    expect(shown()).toBe(8);
    button(el, 'Thu gọn').click(); fixture.detectChanges();
    expect(shown()).toBe(5);
  });
  it('filters by project when there are several', async () => {
    const { el, fixture } = await setup([run(), run({ id: 'o', thread: 'o', project: '/site', cwd: '/site' })]);
    expect(el.querySelectorAll('.ab-card')).toHaveLength(2);
    button(el, 'site').click(); fixture.detectChanges();
    expect(el.querySelectorAll('.ab-card')).toHaveLength(1);
    button(el, 'Mọi dự án').click(); fixture.detectChanges();
    expect(el.querySelectorAll('.ab-card')).toHaveLength(2);
  });
  it('empty_board_shows_sleeping_cat', async () => {
    const { el } = await setup();
    expect(el.textContent).toContain('Chưa có agent nào chạy hôm nay.');
    expect(el.querySelector('.mascot[data-pose="sleep"] .mascot-img')).toBeTruthy();
  });
  it('opens the real card button and returns focus to it', async () => {
    const { el, open } = await setup([run()]);
    const card = el.querySelector<HTMLButtonElement>('button.ab-open')!;
    card.click();
    expect(open).toHaveBeenCalledWith('r', card);
  });
  it('answers once using the supplied option without opening the window', async () => {
    const { el, respond, open } = await setup([run({ permissions: [permission] })]);
    const allow = button(el, 'Cho phép lần này');
    allow.click(); allow.click();
    expect(respond).toHaveBeenCalledExactlyOnceWith('r', 'p', 'yes', false);
    expect(open).not.toHaveBeenCalled();
    expect(allow.closest('button button')).toBeNull();
  });
  it('rejects with the supplied rejection option', async () => {
    const { el, respond, open } = await setup([run({ permissions: [permission] })]);
    button(el, 'Từ chối').click();
    expect(respond).toHaveBeenCalledWith('r', 'p', 'no', false);
    expect(open).not.toHaveBeenCalled();
  });
  it('card_approval_disappears_when_answered', async () => {
    const { el, fixture, runs, respond } = await setup([run({ permissions: [permission] })]);
    const stale = button(el, 'Cho phép lần này');
    runs.runs.update(rs => rs.map(r => ({ ...r, permissions: [] })));
    stale.click(); // Signal changed, DOM has not caught up yet.
    expect(respond).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect(button(el, 'Cho phép lần này')).toBeUndefined();
    expect(el.querySelector('.ab-card')?.getAttribute('data-col')).toBe('running');
  });
  it('shows approval errors and allows retry without choosing allow_always', async () => {
    const { el, fixture, respond } = await setup([run({ permissions: [permission] })]);
    respond.mockRejectedValueOnce(new Error('offline'));
    button(el, 'Cho phép lần này').click();
    await vi.waitFor(() => { fixture.detectChanges(); expect(el.querySelector('[role="alert"]')?.textContent).toContain('Không gửi được'); });
    button(el, 'Cho phép lần này').click();
    expect(respond).toHaveBeenCalledTimes(2);
    expect(respond).toHaveBeenLastCalledWith('r', 'p', 'yes', false);
  });
});

it('ẩn thời lượng dưới một giây trên bảng, không để dấu phân cách đầu', async () => {
  const { el } = await setup([run({ status: 'done', startedAt: 1000, endedAt: 1500, restored: false, permissions: [permission] })]);
  const text = el.querySelector('.ab-meta')!.textContent!.trim();
  expect(text).not.toContain('0:00');
  expect(text.startsWith('·')).toBe(false);
});
