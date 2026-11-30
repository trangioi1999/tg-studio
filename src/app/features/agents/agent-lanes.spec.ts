import { TestBed } from '@angular/core/testing';
import { AgentBackend, Unlisten } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AgentEvent, DetectedAgent } from '../../core/protocol';
import { UiService } from '../../services/app/ui.service';
import { Run } from '../../services/runs/run';
import { RunsService } from '../../services/runs/runs.service';
import { ConsoleLine } from '../chat/conversation/describe-line';
import { AgentLanes } from './agent-lanes';
import { setLang } from '../../i18n/translate';

class FakeBackend extends MockBackend {
  override detectAgents(): Promise<DetectedAgent[]> { return Promise.resolve([]); }
  override listRuns() { return Promise.resolve([]); }
  override onEvent(_: (e: AgentEvent) => void): Promise<Unlisten> { return Promise.resolve(() => {}); }
}

const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r)); };
const run = (over: Partial<Run>): Run => ({
  id: 'r', agent: 'claude', prompt: 'Sửa thanh tiến độ', cwd: '/a', startedAt: 1000, endedAt: 11_000, status: 'done', lines: [], usage: null, exitCode: 0, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
}) as Run;
const tool = (id: string, name: string, at?: number, end?: number): ConsoleLine => ({
  key: `tool:${id}`, label: name, text: `› ${name} src/a.ts`, tone: 'tool', head: { name, arg: 'src/a.ts' },
  ...(at !== undefined ? { at } : {}), ...(end !== undefined ? { end } : {}),
});

async function setup(list: Run[]) {
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
  const runs = TestBed.inject(RunsService);
  await flush();
  runs.runs.set(list);
  runs.selectedId.set(list[0]?.id ?? null);
  const fixture = TestBed.createComponent(AgentLanes);
  const el = fixture.nativeElement as HTMLElement;
  const render = async () => { fixture.detectChanges(); await flush(); fixture.detectChanges(); };
  await render();
  return { runs, el, render, ui: TestBed.inject(UiService) };
}

describe('AgentLanes', () => {
  afterEach(() => setLang('vi'));

  it('follows the language: state word, legend and button', async () => {
    const { el, render } = await setup([run({ id: 'p' })]);
    expect(el.querySelector('.ln-state b')!.textContent).toBe('Xong');
    expect(el.querySelector('.ln-legend')!.textContent).toContain('Chạy lệnh');
    setLang('en');
    await render();
    expect(el.querySelector('.ln-state b')!.textContent).toBe('Done');
    expect(el.querySelector('.ln-legend')!.textContent).toContain('Command');
    expect(el.querySelector('.ln-big')!.textContent!.trim()).toBe('Expand');
  });

  it('draws one lane per run, children indented under their parent', async () => {
    const { el } = await setup([
      run({ id: 'p' }),
      run({ id: 'p~1', prompt: 'Tìm chỗ dùng', startedAt: 2000 }),
      run({ id: 'c', agent: 'codex', parent: 'p', prompt: 'Viết test', startedAt: 3000 }),
    ]);
    const lanes = [...el.querySelectorAll<HTMLElement>('.ln-lane')];
    expect(lanes.map((l) => l.dataset['run'])).toEqual(['p', 'p~1', 'c']);
    expect(lanes.map((l) => l.classList.contains('ln-child'))).toEqual([false, true, true]);
    expect(lanes[1].querySelector('.ln-task')!.textContent).toContain('subagent');
    expect(lanes[2].querySelector('.ln-name')!.textContent).toContain('Codex');
    expect(lanes[0].querySelectorAll('tg-mascot').length).toBe(1);
    expect(el.querySelectorAll('.ln-axis span').length).toBeGreaterThan(1);
    expect(el.querySelectorAll('.ln-legend i').length).toBe(4);
  });

  it('opens a lane’s own log from its head', async () => {
    const { el, render } = await setup([run({ id: 'p', lines: [tool('a', 'Read', 2000, 3000), { key: 'm', text: 'Đã đọc xong tệp', tone: 'text' } as ConsoleLine] })]);
    const head = el.querySelector<HTMLButtonElement>('.ln-top')!;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.ln-log')).toBeNull();
    head.click();
    await render();
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.ln-log')!.textContent).toContain('Đã đọc xong tệp');
    head.click();
    await render();
    expect(head.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens the big window from “Mở to”', async () => {
    const { el, ui } = await setup([run({ id: 'p' })]);
    const open = vi.spyOn(ui, 'openAgentWindow').mockImplementation(() => {});
    el.querySelector<HTMLButtonElement>('.ln-big')!.click();
    expect(open).toHaveBeenCalledWith('p', expect.any(HTMLElement));
  });

  it('places a segment where it happened on the shared axis', async () => {
    // from 1000, to 11000: a step at 6000 sits half way.
    const { el } = await setup([run({ id: 'p', lines: [tool('a', 'Update', 6000, 8000)] })]);
    const seg = el.querySelector<HTMLElement>('.ln-track i')!;
    expect(seg.dataset['k']).toBe('edit');
    expect(parseFloat(seg.style.left)).toBeCloseTo(50, 0);
    expect(parseFloat(seg.style.width)).toBeCloseTo(20, 0);
  });

  it('a reloaded lane without times still shows its step and state, with an empty track', async () => {
    const { el } = await setup([run({ id: 'p', restored: true, lines: [tool('a', 'Bash')] })]);
    expect(el.querySelector('.ln-now')!.textContent).toContain('Bash');
    expect(el.querySelector('.ln-state')!.textContent).toContain('Xong');
    expect(el.querySelectorAll('.ln-track i').length).toBe(0);
  });

  it('with no run shows a sleeping cat and a hint', async () => {
    const { el } = await setup([]);
    expect(el.querySelector('tg-mascot .mascot')!.getAttribute('data-pose')).toBe('sleep');
    expect(el.textContent).toContain('Chưa có agent nào chạy. Gửi một việc, mỗi agent sẽ có một làn ở đây.');
    expect(el.querySelector('.ln-lane')).toBeNull();
  });
});
