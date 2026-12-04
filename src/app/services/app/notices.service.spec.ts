import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AgentEvent } from '../../core/protocol';
import { setLang } from '../../i18n/translate';
import { RunsService } from '../runs/runs.service';
import { Run } from '../runs/run';
import { NoticesService, TOAST_MS } from './notices.service';
import { UiService } from './ui.service';

const run = (over: Partial<Run>): Run => ({
  id: 'r1', agent: 'claude', prompt: 'Fix login redirect loop\nmore', cwd: '/repo', startedAt: 1, endedAt: null, status: 'idle', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't1', project: '/repo', scope: null, waits: [], plan: [], progress: null, perm: 'ask', ...over,
});

class Backend extends MockBackend {
  handler: (e: AgentEvent) => void = () => {};
  override async onEvent(h: (e: AgentEvent) => void) { this.handler = h; return () => {}; }
}

const ev = (over: Partial<AgentEvent>): AgentEvent => ({ runId: 'r1', agent: 'claude', kind: 'turn_end', line: null, data: null, atMs: 2, ...over } as AgentEvent);

describe('NoticesService', () => {
  let backend: Backend;
  let notices: NoticesService;
  let runs: RunsService;
  let ui: UiService;
  beforeEach(async () => {
    setLang('en');
    backend = new Backend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
    notices = TestBed.inject(NoticesService);
    runs = TestBed.inject(RunsService);
    ui = TestBed.inject(UiService);
    await Promise.resolve();
    runs.runs.set([run({}), run({ id: 'r2', thread: 't2', prompt: 'Other' })]);
    runs.selectedId.set('r2');
  });
  afterEach(() => { vi.useRealTimers(); setLang('vi'); TestBed.resetTestingModule(); });

  it('a finished turn in another conversation becomes a toast that opens the review', () => {
    backend.handler(ev({ data: { status: 'done' } }));
    const [toast] = notices.toasts();
    expect(toast).toMatchObject({ tone: 'done', agent: 'claude', title: 'Claude finished', sub: 'Fix login redirect loop' });
    expect(toast.action?.label).toBe('Review');
    toast.action!.run();
    expect(runs.selectedId()).toBe('r1');
  });

  it('also asks the OS to notify, only while the app is in the background', () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    backend.handler(ev({ data: { status: 'done' } }));
    expect(backend.notified).toEqual([]);
    focus.mockReturnValue(false);
    backend.handler(ev({ data: { status: 'failed' } }));
    expect(backend.notified).toEqual([{ title: 'Claude failed', body: 'Fix login redirect loop' }]);
    focus.mockRestore();
  });

  it('says nothing about the conversation on screen, and nothing about a child run', () => {
    runs.selectedId.set('r1');
    backend.handler(ev({ data: { status: 'done' } }));
    runs.selectedId.set('r2');
    runs.runs.update((l) => [...l, run({ id: 'c1', parent: 'r1' })]);
    backend.handler(ev({ runId: 'c1', data: { status: 'failed' } }));
    expect(notices.toasts()).toEqual([]);
    ui.screen.set('usage');
    runs.selectedId.set('r1');
    backend.handler(ev({ data: { status: 'failed' } }));
    expect(notices.toasts()[0]).toMatchObject({ tone: 'fail', title: 'Claude failed' });
  });

  it('a delegation merged back names the child agent and its files', () => {
    backend.handler(ev({ kind: 'bridge', data: { tool: 'delegate_done', child: 'c1', agent: 'codex', status: 'done', filesChanged: ['a', 'b'], conflicts: [] } }));
    expect(notices.toasts()[0]).toMatchObject({ tone: 'run', agent: 'codex', title: 'Codex merged back', sub: '2 files, no conflicts' });
    backend.handler(ev({ kind: 'bridge', data: { tool: 'delegate_done', agent: 'codex', status: 'conflict', filesChanged: ['a'], conflicts: ['a'] } }));
    expect(notices.toasts()[1]).toMatchObject({ tone: 'wait', title: 'Codex merged back with conflicts' });
    backend.handler(ev({ kind: 'bridge', data: { tool: 'delegate', agent: 'codex', status: 'running' } }));
    expect(notices.toasts().length).toBe(2);
  });

  it('a toast leaves after its time, waits under the pointer, and at most four stay', () => {
    vi.useFakeTimers();
    const id = notices.push({ tone: 'muted', agent: null, title: 'a', sub: '', action: null });
    notices.hold(id);
    vi.advanceTimersByTime(TOAST_MS + 1);
    expect(notices.toasts().length).toBe(1);
    notices.release(id);
    vi.advanceTimersByTime(TOAST_MS + 1);
    expect(notices.toasts()).toEqual([]);
    for (const title of ['1', '2', '3', '4', '5']) notices.push({ tone: 'done', agent: null, title, sub: '', action: null, sticky: true });
    expect(notices.toasts().map((x) => x.title)).toEqual(['2', '3', '4', '5']);
  });

  it('a failed check seen from elsewhere offers its log', () => {
    notices.checkFailed('r1', 'npm test', '1 failing');
    const [toast] = notices.toasts();
    expect(toast).toMatchObject({ tone: 'fail', title: 'Check failed after turn', sub: 'npm test · 1 failing' });
    toast.action!.run();
    expect(ui.logRun()).toBe('r1');
  });
});
