import { TestBed } from '@angular/core/testing';
import { AgentBackend, Unlisten } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AgentEvent, DetectedAgent } from '../../core/protocol';
import { UiService } from '../../services/app/ui.service';
import { RunsService } from '../../services/runs/runs.service';
import { Run } from '../../services/runs/run';
import { setLang } from '../../i18n/translate';
import { Terminal, blockTime, commandFixMessage } from './terminal';
import { TerminalsService, XTERM, XtermLike } from '../../services/app/terminals.service';

const fakeXterm = async (): Promise<XtermLike> => ({ cols: 80, rows: 24, open() {}, write() {}, onData() {}, fit() {}, focus() {}, refreshTheme() {}, clear() {}, dispose() {} });

class FakeBackend extends MockBackend {
  override detectAgents(): Promise<DetectedAgent[]> { return Promise.resolve([]); }
  override listRuns() { return Promise.resolve([]); }
  override onEvent(_: (e: AgentEvent) => void): Promise<Unlisten> { return Promise.resolve(() => {}); }
}

const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r)); };
const run = (over: Partial<Run>): Run => ({
  id: 'r', agent: 'claude', prompt: '', cwd: '/a', startedAt: 1, endedAt: null, status: 'done', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
}) as Run;

describe('Bottom panel log', () => {
  it('opens in the Code view, folds back in Chat, and remembers a fold made in Code', async () => {
    try { localStorage.removeItem('tg.codeTermFolded'); } catch { /* none */ }
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
    const ui = TestBed.inject(UiService);
    await flush();
    const fixture = TestBed.createComponent(Terminal);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const open = () => el.querySelector('.sp-drawer-toggle')!.getAttribute('aria-expanded');
    expect(open()).toBe('false');
    ui.setView('code');
    fixture.detectChanges();
    expect(open()).toBe('true');
    el.querySelector<HTMLButtonElement>('.sp-drawer-toggle')!.click();
    fixture.detectChanges();
    ui.setView('chat');
    fixture.detectChanges();
    ui.setView('code');
    fixture.detectChanges();
    expect(open()).toBe('false');
    try { localStorage.removeItem('tg.codeTermFolded'); } catch { /* none */ }
  });

  it('counts errors on the Log tab and stops following when turned off', async () => {
    try { localStorage.removeItem('tg.bottom'); } catch { /* none */ }
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
    const runs = TestBed.inject(RunsService);
    await flush();
    runs.runs.set([run({ id: 'p', lines: [{ text: 'ok', tone: 'text' }, { text: 'lỗi 1', tone: 'error' }, { text: 'lỗi 2', tone: 'error' }] })]);
    runs.selectedId.set('p');
    const fixture = TestBed.createComponent(Terminal);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.term')!.classList).toContain('tg-terminal-scope');
    expect(el.querySelector('.term-badge')!.textContent).toBe('2');
    [...el.querySelectorAll<HTMLButtonElement>('.term-tab')].find((b) => b.textContent!.startsWith('Log'))!.click();
    fixture.detectChanges();
    const follow = [...el.querySelectorAll<HTMLButtonElement>('.lg-chip')].find((b) => b.textContent!.trim() === 'Theo dõi')!;
    expect(follow.getAttribute('aria-pressed')).toBe('true');
    follow.click();
    fixture.detectChanges();
    expect(follow.getAttribute('aria-pressed')).toBe('false');
  });

  it('shows only the run pinned from the agent window, until cleared', async () => {
    try { localStorage.removeItem('tg.bottom'); } catch { /* none */ }
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
    const runs = TestBed.inject(RunsService);
    await flush();
    runs.runs.set([
      run({ id: 'p', startedAt: 1, lines: [{ text: 'cha làm', tone: 'text' }] }),
      run({ id: 'c', agent: 'codex', parent: 'p', prompt: 'Review', startedAt: 2, lines: [{ text: 'con làm', tone: 'text' }] }),
    ]);
    runs.selectedId.set('p');
    const fixture = TestBed.createComponent(Terminal);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.lg-body')).toBeNull();

    TestBed.inject(UiService).logRun.set('c');
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    expect(el.querySelectorAll('.lg-sec').length).toBe(1);
    expect(el.querySelector('.lg-body')!.textContent).toContain('con làm');
    const chip = el.querySelector<HTMLButtonElement>('[aria-label="Bỏ lọc theo agent này"]')!;
    expect(chip.textContent).toContain('Codex');
    chip.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.lg-sec').length).toBe(2);
    expect(TestBed.inject(UiService).logRun()).toBeNull();
  });

  it('reopens the Log when the same run is pinned again', async () => {
    try { localStorage.removeItem('tg.bottom'); } catch { /* none */ }
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
    const runs = TestBed.inject(RunsService);
    await flush();
    runs.runs.set([run({ id: 'p' }), run({ id: 'c', agent: 'codex', parent: 'p', startedAt: 2 })]);
    runs.selectedId.set('p');
    const ui = TestBed.inject(UiService);
    const fixture = TestBed.createComponent(Terminal);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    ui.pinLog('c');
    fixture.detectChanges();
    expect(el.querySelector('.lg-body')).toBeTruthy();
    el.querySelector<HTMLButtonElement>('[aria-label="Thu ngăn dưới"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('.lg-body')).toBeNull();
    ui.pinLog('c');
    fixture.detectChanges();
    expect(el.querySelector('.lg-body')).toBeTruthy();
  });

  it('switches its labels to English without being recreated', async () => {
    try { localStorage.removeItem('tg.bottom'); } catch { /* none */ }
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
    await flush();
    const fixture = TestBed.createComponent(Terminal);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const toggle = el.querySelector('.sp-drawer-toggle')!;
    const before = toggle.getAttribute('aria-label');
    expect(['Mở ngăn dưới', 'Thu ngăn dưới']).toContain(before);
    try {
      setLang('en');
      fixture.detectChanges();
      expect(toggle.getAttribute('aria-label')).toBe(before === 'Mở ngăn dưới' ? 'Open the bottom drawer' : 'Fold the bottom drawer');
      expect(el.querySelector('.term-tabs')!.getAttribute('aria-label')).toBe('Bottom drawer');
    } finally {
      setLang('vi');
    }
  });
});

describe('Terminal command blocks', () => {
  afterEach(() => setLang('vi'));

  it('times blocks like the board and tells the agent the command and its output', () => {
    expect(blockTime(120)).toBe('0.1 s');
    expect(blockTime(6400)).toBe('6.4 s');
    expect(blockTime(130_000)).toBe('2 m 10 s');
    const msg = commandFixMessage({ command: 'npm test', startedAt: 0, endedAt: 1, code: 1, output: 'a\nFAIL b' });
    expect(msg).toContain('`npm test`');
    expect(msg).toContain('mã 1');
    expect(msg).toContain('FAIL b');
  });

  it('shows the latest block; a failed one asks the conversation agent to fix it', async () => {
    try { localStorage.setItem('tg.bottom', 'shell'); } catch { /* none */ }
    const backend = new FakeBackend();
    const sent: [string, string][] = [];
    backend.sendMessage = async (id: string, text: string) => { sent.push([id, text]); };
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }, { provide: XTERM, useValue: fakeXterm }] });
    setLang('en');
    const runs = TestBed.inject(RunsService);
    await flush();
    runs.runs.set([run({ id: 'p', status: 'idle' })]);
    runs.selectedId.set('p');
    const fixture = TestBed.createComponent(Terminal);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.sp-drawer-toggle')!.click();
    fixture.detectChanges();
    const terminals = TestBed.inject(TerminalsService);
    terminals.commands.set({ t: [{ command: 'npm run dev', startedAt: 0, endedAt: null, code: null, output: '' }] });
    fixture.detectChanges();
    expect(el.querySelector('.tk')!.getAttribute('data-state')).toBe('running');
    expect(el.querySelector('.tk-meta')!.textContent).toContain('Stop');
    terminals.commands.set({ t: [{ command: 'npm test', startedAt: 0, endedAt: 6400, code: 1, output: 'FAIL agent-window.spec.ts' }] });
    fixture.detectChanges();
    expect(el.querySelector('.tk')!.getAttribute('data-state')).toBe('fail');
    expect(el.querySelector('.tk-meta')!.textContent).toContain('✗ exit 1');
    expect(el.querySelector('.tk-meta')!.textContent).toContain('6.4 s');
    const fix = el.querySelector<HTMLButtonElement>('.tk-fix')!;
    expect(fix.textContent).toContain('Ask Claude to fix');
    fix.click();
    await flush();
    fixture.detectChanges();
    expect(sent[0][0]).toBe('p');
    expect(sent[0][1]).toContain('FAIL agent-window.spec.ts');
    expect(el.querySelector('.tk-fix.sent')!.textContent).toContain('Sent to Claude');
  });

  it('maximizes over the side panel and opens tabs with ⌘T and ⌘⇧L', async () => {
    try { localStorage.setItem('tg.bottom', 'shell'); } catch { /* none */ }
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }, { provide: XTERM, useValue: fakeXterm }] });
    const runs = TestBed.inject(RunsService);
    await flush();
    runs.runs.set([run({ id: 'p' })]);
    runs.selectedId.set('p');
    const fixture = TestBed.createComponent(Terminal);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', ctrlKey: true, shiftKey: true }));
    fixture.detectChanges();
    expect(el.querySelector('.lg-body')).not.toBeNull();
    expect(TestBed.inject(UiService).sideOpen()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true }));
    fixture.detectChanges();
    expect(el.querySelector('.lg-body')).toBeNull();
    el.querySelector<HTMLButtonElement>('[aria-label="Phóng to"]')!.click();
    fixture.detectChanges();
    expect(el.classList).toContain('max');
  });
});
