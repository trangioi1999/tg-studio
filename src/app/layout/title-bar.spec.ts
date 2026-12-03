import { TestBed } from '@angular/core/testing';
import { AgentBackend, Unlisten } from '../core/backend';
import { MockBackend } from '../core/mock/mock-backend';
import { AgentEvent, DetectedAgent } from '../core/protocol';
import { UiService } from '../services/app/ui.service';
import { RunsService } from '../services/runs/runs.service';
import { ConfirmService } from '../services/app/confirm.service';
import { ThreadsService } from '../services/runs/threads.service';
import { Run } from '../services/runs/run';
import { TitleBar } from './title-bar';

class FakeBackend extends MockBackend {
  override detectAgents(): Promise<DetectedAgent[]> { return Promise.resolve([]); }
  override listRuns() { return Promise.resolve([]); }
  override onEvent(_: (e: AgentEvent) => void): Promise<Unlisten> { return Promise.resolve(() => {}); }
}

const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r)); };
const run = (over: Partial<Run>): Run => ({
  id: 'r', agent: 'claude', prompt: 'Sửa', cwd: '/a', startedAt: 1, endedAt: null, status: 'done', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
}) as Run;

async function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
  const runs = TestBed.inject(RunsService);
  await flush();
  const fixture = TestBed.createComponent(TitleBar);
  const el = fixture.nativeElement as HTMLElement;
  const render = () => fixture.detectChanges();
  render();
  return { runs, ui: TestBed.inject(UiService), el, render };
}

const more = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('[aria-label="Thao tác cuộc trò chuyện"][aria-haspopup]');

describe('Title bar', () => {
  it('the Agent view carries the count of approval cards, hidden at 0', async () => {
    const { runs, el, render } = await setup();
    const agentTab = () => [...el.querySelectorAll<HTMLButtonElement>('.tb-views button')].find((b) => b.textContent!.includes('Agent'))!;
    expect(agentTab().querySelector('.tb-badge')).toBeNull();
    runs.runs.set([run({ status: 'running', permissions: [{}, {}] as Run['permissions'] })]);
    render();
    expect(agentTab().querySelector('.tb-badge')?.textContent?.trim()).toBe('2');
  });

  it('shows the … menu only for an open conversation, and the panel toggle only on the chat', async () => {
    const { runs, ui, el, render } = await setup();
    expect(more(el)).toBeNull();
    runs.runs.set([run({})]);
    runs.selectedId.set('r');
    render();
    expect(more(el)).toBeTruthy();
    expect(el.querySelector('[aria-label="Panel"]')).toBeTruthy();
    ui.openSettings();
    render();
    expect(more(el)).toBeNull();
    expect(el.querySelector('[aria-label="Panel"]')).toBeNull();
  });

  it('deletes the conversation after a confirmation', async () => {
    const { runs, el, render } = await setup();
    runs.runs.set([run({ place: 'direct' })]);
    runs.selectedId.set('r');
    render();
    const remove = vi.spyOn(TestBed.inject(ThreadsService), 'remove').mockResolvedValue();
    more(el)!.click();
    render();
    el.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();
    render();
    // The menu closes and the confirmation dialog (board `ConfirmDelete`) asks.
    expect(el.querySelector('.tb-menu')).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    const ask = TestBed.inject(ConfirmService).current()!;
    expect(ask.note).toContain('không bị đụng tới');
    await ask.run();
    expect(remove).toHaveBeenCalledWith('t');
  });
});
