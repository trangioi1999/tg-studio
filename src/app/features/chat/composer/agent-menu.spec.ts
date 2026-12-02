import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../../core/backend';
import { MockBackend } from '../../../core/mock/mock-backend';
import { Run } from '../../../services/runs/run';
import { RunsService } from '../../../services/runs/runs.service';
import { AgentsService } from '../../../services/agents/agents.service';
import { AccountsService } from '../../../services/agents/accounts.service';
import { WorkspaceService } from '../../../services/workspace.service';
import { AgentPanel } from '../agent-panel';
import { ChatState } from '../chat.state';

const WORK = 'c0ffee00c0ffee00c0ffee00c0ffee01';
const GATEWAY = 'c0ffee00c0ffee00c0ffee00c0ffee02';
const settle = () => new Promise((r) => setTimeout(r, 0));
const run = (over: Partial<Run> = {}): Run => ({
  id: 'r1', agent: 'claude', prompt: 'p', cwd: '/demo', startedAt: 1, endedAt: null, status: 'idle', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/demo', scope: null, waits: [], plan: [], progress: null, perm: 'ask', account: WORK, ...over,
});

async function setup(r: Run) {
  const backend = new MockBackend();
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  await TestBed.inject(AgentsService).refresh();
  await TestBed.inject(AccountsService).refresh();
  await TestBed.inject(WorkspaceService).setFolder('/demo');
  const runs = TestBed.inject(RunsService);
  runs.runs.set([r]);
  runs.selectedId.set(r.id);
  const fixture = TestBed.createComponent(AgentPanel);
  fixture.detectChanges();
  const chat = fixture.debugElement.injector.get(ChatState);
  return { fixture, el: fixture.nativeElement as HTMLElement, chat, backend, runs };
}

describe('agent menu accounts', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lists the agent accounts above the models and picks one', async () => {
    const { fixture, el, chat } = await setup(run());
    chat.pickAgent('claude');
    chat.menu.set('agent');
    fixture.detectChanges();
    const section = el.querySelector('.cx-accounts')!;
    expect(section.querySelector('.pop-title')?.textContent).toContain('Tài khoản Claude Code');
    const names = [...section.querySelectorAll('.opt .ac-opt-name')].map((n) => n.textContent?.trim());
    expect(names).toEqual(['Mặc định', 'Công việc', 'tg-gateway']);
    const pick = vi.spyOn(chat, 'pickAccount');
    ([...section.querySelectorAll<HTMLButtonElement>('.opt')].find((b) => b.textContent?.includes('tg-gateway')))!.click();
    expect(pick).toHaveBeenCalledWith('claude', GATEWAY);
  });

  it('groups the models of a gateway account by route', async () => {
    const { fixture, el, chat } = await setup(run());
    await chat.pickAccount('claude', GATEWAY);
    await settle();
    chat.pickAgent('claude');
    chat.menu.set('agent');
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const groups = [...el.querySelectorAll('.cx-route')].map((g) => g.textContent?.trim());
    expect(groups[0]).toContain('Kiro');
    expect(groups.some((g) => g?.includes('Claude API'))).toBe(true);
    expect(el.querySelector('.detail-col')?.textContent).toContain('anthropic/claude-opus-5-5');
  });

  it('names the account a turn ran as, not the default one', async () => {
    const { fixture, el, runs } = await setup(run());
    expect(el.querySelector('.turn-who .ac-chip-name')?.textContent?.trim()).toBe('Công việc');
    runs.runs.set([run({ account: null })]);
    fixture.detectChanges();
    expect(el.querySelector('.turn-who .ac-chip')).toBeNull();
    runs.runs.set([run({ account: 'default' })]);
    fixture.detectChanges();
    expect(el.querySelector('.turn-who .ac-chip')).toBeNull();
  });

  it('opens a new session with a recap when the account changed', async () => {
    const { chat, backend } = await setup(run());
    await chat.pickAccount('claude', GATEWAY);
    const task = vi.spyOn(backend, 'startTask');
    const send = vi.spyOn(backend, 'sendMessage');
    chat.pickAgent('claude');
    chat.setPerm('ask');
    chat.prompt.set('tiếp đi');
    await chat.send();
    expect(send).not.toHaveBeenCalled();
    const args = task.mock.calls[0] as unknown[];
    expect(args[13]).toBe(true);
    expect(args[15]).toBe(GATEWAY);
    expect(args[6]).toBeTruthy();
  });
});
