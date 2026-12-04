import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AgentBackend, Unlisten } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AgentEvent, DetectedAgent } from '../../core/protocol';
import { ConfirmService } from '../../services/app/confirm.service';
import { RunsService } from '../../services/runs/runs.service';
import { ThreadsService } from '../../services/runs/threads.service';
import { Run } from '../../services/runs/run';
import { ChatState } from './chat.state';
import { ChatHeader } from './chat-header';

class FakeBackend extends MockBackend {
  override detectAgents(): Promise<DetectedAgent[]> { return Promise.resolve([]); }
  override listRuns() { return Promise.resolve([]); }
  override onEvent(_: (e: AgentEvent) => void): Promise<Unlisten> { return Promise.resolve(() => {}); }
}

@Component({ imports: [ChatHeader], providers: [ChatState], template: '<tg-chat-header />' })
class Host {}

const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r)); };
const run = (over: Partial<Run>): Run => ({
  id: 'r', agent: 'claude', prompt: 'Sửa tiêu đề\nchi tiết', cwd: '/a', startedAt: 1, endedAt: null, status: 'done', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
}) as Run;

async function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
  const runs = TestBed.inject(RunsService);
  await flush();
  const fixture = TestBed.createComponent(Host);
  const el = fixture.nativeElement as HTMLElement;
  const render = () => fixture.detectChanges();
  render();
  return { runs, el, render };
}

const more = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('[aria-label="Thao tác cuộc trò chuyện"][aria-haspopup]');

describe('Chat header', () => {
  it('names the conversation with its status, and offers … only when one is open', async () => {
    const { runs, el, render } = await setup();
    expect(more(el)).toBeNull();
    runs.runs.set([run({ status: 'running', permissions: [{}] as Run['permissions'] })]);
    runs.selectedId.set('r');
    render();
    expect(el.querySelector('.ch-title')?.textContent?.trim()).toBe('Sửa tiêu đề');
    expect(el.querySelector('.ch-head .pill')?.getAttribute('data-status')).toBe('needs_you');
    expect(more(el)).toBeTruthy();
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
