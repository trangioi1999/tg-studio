import { TestBed } from '@angular/core/testing';
import { AgentBackend, Unlisten } from '../core/backend';
import { MockBackend } from '../core/mock/mock-backend';
import { AgentEvent, DetectedAgent } from '../core/protocol';
import { UiService } from '../services/app/ui.service';
import { RunsService } from '../services/runs/runs.service';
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

describe('Title bar', () => {
  it('the Agent view carries the count of approval cards, hidden at 0', async () => {
    const { runs, el, render } = await setup();
    const agentTab = () => [...el.querySelectorAll<HTMLButtonElement>('.tb-views button')].find((b) => b.textContent!.includes('Agent'))!;
    expect(agentTab().querySelector('.tb-badge')).toBeNull();
    runs.runs.set([run({ status: 'running', permissions: [{}, {}] as Run['permissions'] })]);
    render();
    expect(agentTab().querySelector('.tb-badge')?.textContent?.trim()).toBe('2');
  });

  it('shows the panel toggle only on the chat view, and Back / Forward follow the history', async () => {
    const { ui, el, render } = await setup();
    const back = () => el.querySelector<HTMLButtonElement>('[aria-label="Quay lại"]')!;
    expect(el.querySelector('[aria-label="Panel"]')).toBeTruthy();
    expect(back().disabled).toBe(true);
    ui.setView('code');
    TestBed.tick();
    render();
    expect(el.querySelector('[aria-label="Panel"]')).toBeNull();
    expect(back().disabled).toBe(false);
    back().click();
    TestBed.tick();
    render();
    expect(ui.view()).toBe('chat');
  });

  it('lists the views in board order with their icons', async () => {
    const { el } = await setup();
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('.tb-views button')];
    expect(tabs.map((b) => b.textContent!.trim())).toEqual(['Chat', 'Agent', 'Code']);
    expect(tabs.every((b) => b.querySelector('svg'))).toBe(true);
  });
});
