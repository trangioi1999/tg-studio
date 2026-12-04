import { setLang } from '../../i18n/translate';
import { Run } from '../../services/runs/run';
import { suggestMessage } from './compare';

const run = (over: Partial<Run>): Run => ({
  id: 'r', agent: 'claude', prompt: 'Thêm export CSV', cwd: '/a', startedAt: 1, endedAt: null, status: 'done', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
});

describe('suggestMessage', () => {
  afterEach(() => setLang('vi'));

  it('does not follow the UI language', () => {
    const r = run({ lastMessage: '\nĐã thêm nút xuất CSV\nchi tiết' });
    const vi = suggestMessage(r);
    setLang('en');
    expect(suggestMessage(r)).toBe(vi);
    expect(vi).toBe('Đã thêm nút xuất CSV');
    expect(suggestMessage(run({}))).toBe('Thêm export CSV');
  });
});

describe('Compare cards (board Compare)', () => {
  it('shows stats, files with their additions, a diff peek and Use this version', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { signal } = await import('@angular/core');
    const { RunsService } = await import('../../services/runs/runs.service');
    const { Compare } = await import('./compare');
    const hunk = { id: 'h', header: '@@', oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: [' a', '-b', '+c', '+d'], added: 2, removed: 1 };
    const runs = [run({ id: 'a', group: 'g', model: 'opus' }), run({ id: 'b', agent: 'codex', group: 'g' })];
    TestBed.configureTestingModule({ providers: [{ provide: RunsService, useValue: {
      groupRuns: () => runs, choices: signal({}), composites: signal({}),
      checkCommand: async () => null,
      getDiff: async (id: string) => (id === 'a' ? [{ path: 'src/a.ts', status: 'M', binary: false, patchHeader: '', hunks: [hunk] }] : []),
    } }] });
    const fixture = TestBed.createComponent(Compare);
    fixture.componentRef.setInput('group', 'g');
    fixture.detectChanges();
    await vi.waitFor(() => { fixture.detectChanges(); expect(fixture.nativeElement.querySelector('.compare-diff')).not.toBeNull(); });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.cp-title .st-lbl')?.textContent).toBe('So sánh · 2 agent · cùng yêu cầu');
    const first = el.querySelectorAll('.compare-card')[0];
    expect(first.querySelector('.compare-who b')?.textContent).toBe('Claude');
    expect(first.querySelector('.compare-who span')?.textContent).toBe('opus');
    expect(first.querySelector('.compare-add')?.textContent).toBe('+2');
    expect(Array.from(first.querySelectorAll('.compare-diff div')).map((d) => d.getAttribute('data-sign'))).toEqual([' ', '-', '+', '+']);
    expect(first.querySelector('.compare-use')?.textContent?.trim()).toBe('Dùng bản này');
    expect(el.querySelector('.compare-note')).not.toBeNull();
  });
});
