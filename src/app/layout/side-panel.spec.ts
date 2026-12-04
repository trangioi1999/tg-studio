import { TestBed } from '@angular/core/testing';
import { AgentBackend, Unlisten } from '../core/backend';
import { MockBackend } from '../core/mock/mock-backend';
import { AgentEvent, DetectedAgent, FileDiff } from '../core/protocol';
import { UiService } from '../services/app/ui.service';
import { XTERM, XtermLike } from '../services/app/terminals.service';
import { RunsService } from '../services/runs/runs.service';
import { Run } from '../services/runs/run';
import { WorkspaceService } from '../services/workspace.service';
import { QuickOpen } from '../features/files/quick-open';
import { SidePanel } from './side-panel';

const diff = (path: string): FileDiff => ({ path, status: 'M', binary: false, patchHeader: '', hunks: [] });
const DIFFS = [diff('src/a.ts'), diff('src/b.ts')];

class FakeBackend extends MockBackend {
  override detectAgents(): Promise<DetectedAgent[]> { return Promise.resolve([]); }
  override listRuns() { return Promise.resolve([]); }
  override onEvent(_: (e: AgentEvent) => void): Promise<Unlisten> { return Promise.resolve(() => {}); }
  override getDiff(): Promise<FileDiff[]> { return Promise.resolve(DIFFS); }
  override listFiles(): Promise<string[]> { return Promise.resolve(['src/a.ts', 'src/b.ts']); }
  override runDir(): Promise<string> { return Promise.resolve('/a'); }
}

class FakeTerm implements XtermLike {
  cols = 80;
  rows = 24;
  open(el: HTMLElement) { el.appendChild(document.createElement('div')).className = 'fake-xterm'; }
  write() {}
  onData() {}
  fit() {}
  focus() {}
  refreshTheme() {}
  clear() {}
  dispose() {}
}

const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r)); };
const run = (over: Partial<Run>): Run => ({
  id: 'r', agent: 'claude', prompt: 'Sửa thanh tiến độ', cwd: '/a', startedAt: 1, endedAt: null, status: 'done', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
}) as Run;

async function setup(list: Run[] = [run({})]) {
  try { localStorage.removeItem('tg.bottom'); } catch { /* none */ }
  TestBed.configureTestingModule({
    providers: [
      { provide: AgentBackend, useValue: new FakeBackend() },
      { provide: XTERM, useValue: async () => new FakeTerm() },
    ],
  });
  const runs = TestBed.inject(RunsService);
  await flush();
  runs.runs.set(list);
  runs.selectedId.set(list[0].id);
  const ui = TestBed.inject(UiService);
  const ws = TestBed.inject(WorkspaceService);
  ui.sideOpen.set(true);
  const fixture = TestBed.createComponent(SidePanel);
  const el = fixture.nativeElement as HTMLElement;
  const render = async () => { fixture.detectChanges(); await flush(); fixture.detectChanges(); };
  await render();
  return { runs, ui, ws, el, render };
}

const tabs = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.sp-tabs [role="tab"]')];

describe('Side panel', () => {
  // jsdom has no scrolling; the tree scrolls the open file into view.
  beforeAll(() => { Element.prototype.scrollIntoView ??= () => {}; });

  it('has three tabs, Thay đổi counts the selected run’s changed files', async () => {
    const { el, ws, ui, render } = await setup();
    ws.diffs.set({ r: DIFFS });
    await render();
    const t = tabs(el);
    expect(t.map((b) => [b.querySelector('span')!.textContent!.trim(), b.querySelector('.sp-n')?.textContent ?? null])).toEqual([['Tiến độ', null], ['Thay đổi', '2'], ['Tệp', null]]);
    expect(ui.panelTab()).toBe('progress');
    expect(t[0].getAttribute('aria-selected')).toBe('true');
    // The Progress pane: the conversation's agents and the card that opens its changes.
    const pane = el.querySelector('.sp-pane[data-pane="progress"]')!;
    expect(pane.querySelector('.pg-agent')!.textContent).toContain('chính');
    expect(pane.querySelector('.pg-changes')!.textContent).toContain('2 tệp');
    pane.querySelector<HTMLButtonElement>('.pg-changes')!.click();
    await render();
    expect(ui.panelTab()).toBe('changes');
    t[0].click();
    await render();
    t[1].click();
    await render();
    expect(ui.panelTab()).toBe('changes');
    expect(el.querySelector('.sp-pane[data-pane="changes"]:not([hidden]) tg-diff-viewer')).toBeTruthy();
  });

  it('opens the Thay đổi tab from ui.openRun(id, "changes")', async () => {
    const { ui } = await setup();
    ui.sideOpen.set(false);
    ui.openRun('r', 'changes');
    expect(ui.panelTab()).toBe('changes');
    expect(ui.sideOpen()).toBe(true);
  });

  it('shows Compare inside the Thay đổi pane for a run of a parallel group', async () => {
    const { el, ui, render } = await setup([run({ id: 'r', group: 'g' }), run({ id: 's', agent: 'codex', group: 'g' })]);
    ui.panelTab.set('changes');
    await render();
    const btn = [...el.querySelectorAll<HTMLButtonElement>('.sp-pane[data-pane="changes"] button')].find((b) => b.textContent!.includes('So sánh'))!;
    btn.click();
    await render();
    expect(el.querySelector('.sp-pane[data-pane="changes"] tg-compare')).toBeTruthy();
    ui.openRun('s', 'changes');
    await render();
    expect(el.querySelector('.sp-pane[data-pane="changes"] tg-compare')).toBeNull();
  });

  it('moves to Tệp when ⌘P opens a file, even from the Agent tab', async () => {
    const { ui } = await setup();
    expect(ui.panelTab()).toBe('progress');
    const qo = TestBed.createComponent(QuickOpen);
    qo.detectChanges();
    qo.componentInstance['choose']({ kind: 'file', key: 'f:src/a.ts', path: 'src/a.ts' });
    expect(ui.panelTab()).toBe('files');
  });

  it('does not change tab on its own when the agent opens a file it works on', async () => {
    const { ui, ws, el, render } = await setup();
    ui.panelTab.set('changes');
    ws.open({ kind: 'file', runId: 'r', path: 'src/a.ts' }, { preview: true, quiet: true });
    ws.diffs.set({ r: DIFFS });
    await render();
    expect(ui.panelTab()).toBe('changes');
    ws.openFile('r', 'src/b.ts');
    expect(ui.panelTab()).toBe('files');
    expect(el).toBeTruthy();
  });

  it('keeps the same xterm element when the bottom drawer folds and opens again', async () => {
    const { el, render } = await setup();
    const toggle = () => el.querySelector<HTMLButtonElement>('.sp-drawer-toggle')!;
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    toggle().click();
    await render();
    const first = el.querySelector('.fake-xterm');
    expect(first).toBeTruthy();
    toggle().click();
    await render();
    expect(el.querySelector('.fake-xterm')).toBeNull();
    toggle().click();
    await render();
    expect(el.querySelector('.fake-xterm')).toBe(first);
  });

  it('leaves only files and editors in the Workbench tab bar', async () => {
    const { el, ws, render } = await setup([run({ id: 'r', group: 'g' }), run({ id: 's', agent: 'codex', group: 'g' })]);
    ws.diffs.set({ r: DIFFS });
    ws.openFile('r', 'src/a.ts');
    await render();
    const bar = el.querySelector('tg-workbench .tabs')!;
    const labels = [...bar.querySelectorAll('[role="tab"]')].map((t) => t.textContent!.trim());
    expect(labels.some((l) => l.includes('Thay đổi') || l.includes('So sánh'))).toBe(false);
    expect(labels.some((l) => l.includes('a.ts'))).toBe(true);
    expect(bar.querySelector('[aria-label="Đóng panel"]')).toBeNull();
  });
});
