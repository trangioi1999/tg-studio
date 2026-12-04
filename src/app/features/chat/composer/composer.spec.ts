import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../../core/backend';
import { MockBackend } from '../../../core/mock/mock-backend';
import { Run } from '../../../services/runs/run';
import { RunsService } from '../../../services/runs/runs.service';
import { AgentsService } from '../../../services/agents/agents.service';
import { WorkspaceService } from '../../../services/workspace.service';
import { AgentPanel } from '../agent-panel';
import { ChatState } from '../chat.state';
import { setLang } from '../../../i18n/translate';

const run = (over: Partial<Run> = {}): Run => ({
  id: 'r1', agent: 'claude', prompt: 'p', cwd: '/demo', startedAt: 1, endedAt: null, status: 'idle', lines: [], usage: null, exitCode: null, restored: false,
  task: false, permissions: [], lastMessage: '', group: null, thread: 't', project: '/demo', scope: null, waits: [], plan: [], progress: null,
  context: { used: 56_700, size: 1_000_000, percent: 5.67, source: 'claude' }, ...over,
});

async function setup(r: Run) {
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
  await TestBed.inject(AgentsService).refresh();
  await TestBed.inject(WorkspaceService).setFolder('/demo');
  const runs = TestBed.inject(RunsService);
  runs.runs.set([r]);
  runs.selectedId.set(r.id);
  const fixture = TestBed.createComponent(AgentPanel);
  fixture.detectChanges();
  const chat = fixture.debugElement.injector.get(ChatState);
  return { fixture, el: fixture.nativeElement as HTMLElement, chat };
}

const tipOf = (el: HTMLElement, sel: string) => el.querySelector<HTMLElement>(`.cx-row ${sel}`)?.getAttribute('data-tip');
/** The words a chip shows (board `Chat`: "Claude · Opus 4.5", "Ask first", "In place"). */
const textOf = (el: HTMLElement, sel: string) => el.querySelector<HTMLElement>(`.cx-row ${sel}`)?.textContent!.replace(/\s+/g, ' ').trim();

describe('composer, labeled chips', () => {
  afterEach(() => localStorage.removeItem('tg.repo'));

  it('every button is named; icon buttons carry a tooltip equal to the name', async () => {
    const { el } = await setup(run());
    const all = Array.from(el.querySelectorAll<HTMLButtonElement>('.cx-row button'));
    expect(all.length).toBeGreaterThanOrEqual(5);
    for (const b of all) {
      const name = b.getAttribute('aria-label') ?? b.textContent!.trim();
      expect(name, b.outerHTML).toBeTruthy();
      if (b.classList.contains('cx-ib') || b.classList.contains('cx-send')) expect(b.getAttribute('data-tip')).toBe(b.getAttribute('aria-label'));
    }
  });

  it('switches its labels to English while open', async () => {
    const { fixture, el, chat } = await setup(run());
    chat.setPerm('ask');
    fixture.detectChanges();
    expect(tipOf(el, '.cx-plus')).toBe('Thêm tệp, lệnh hoặc skill');
    setLang('en');
    try {
      fixture.detectChanges();
      expect(tipOf(el, '.cx-plus')).toBe('Add a file, command or skill');
      expect(textOf(el, 'tg-perm-menu button')).toBe('Ask first');
      expect(textOf(el, 'tg-place-menu button')).toBe('In place');
      expect(el.querySelector('textarea')!.getAttribute('placeholder')).toBe('Describe the change. Drop files or screenshots here.');
      expect(el.querySelector('.chat-tab')!.textContent!.trim()).toBe('Chat');
    } finally {
      setLang('vi');
    }
    fixture.detectChanges();
    expect(textOf(el, 'tg-perm-menu button')).toBe('Hỏi trước');
  });

  it('says who works, what it may do, where, and how full the context is', async () => {
    const { fixture, el, chat } = await setup(run());
    chat.setPerm('ask');
    fixture.detectChanges();
    expect(tipOf(el, '.cx-plus')).toBe('Thêm tệp, lệnh hoặc skill');
    expect(textOf(el, 'tg-agent-menu button')).toMatch(/^Claude/);
    expect(el.querySelector('.cx-row tg-agent-menu button')!.getAttribute('aria-label')).toMatch(/^Claude Code/);
    expect(textOf(el, 'tg-perm-menu button')).toBe('Hỏi trước');
    expect(textOf(el, 'tg-place-menu button')).toBe('Làm thẳng');
    expect(el.querySelector('.cx-row tg-place-menu button')!.getAttribute('aria-label')).toBe('Thư mục này');
    expect(textOf(el, '.ctx-chip')).toBe('6% · 56.7k / 1M');
    expect(el.querySelector('.cx-row .ctx-chip')!.getAttribute('aria-label')).toBe('6%  56.7k / 1M');
    chat.setPerm('auto');
    chat.setPlace('draft', 'main');
    fixture.detectChanges();
    expect(textOf(el, 'tg-perm-menu button')).toBe('Tự làm');
    expect(textOf(el, 'tg-place-menu button')).toBe('Bản nháp · main');
    chat.setPerm('read');
    fixture.detectChanges();
    expect(textOf(el, 'tg-perm-menu button')).toBe('Chỉ hỏi');
  });

  it('shows one Tegi: the approval card hides the dock cat', async () => {
    const { el } = await setup(run({ status: 'running', permissions: [{ requestId: 'p', toolCall: { rawInput: { command: 'npm test' } }, options: [], rule: null }] }));
    expect(el.querySelector('tg-dock-mascot')).toBeNull();
    expect(el.querySelectorAll('tg-mascot').length).toBe(1);
    expect(el.querySelector('.permission-hold')?.textContent).toContain('Tegi');
  });

  it('carries a short closed session on without asking', async () => {
    const { fixture, el, chat } = await setup(run({ restored: true, status: 'done', task: true, perm: 'ask', place: 'direct' }));
    fixture.detectChanges();
    expect(el.querySelector('.rs-mode')).toBeNull();
    expect(chat.resumeMode()).toBe('resume');
  });

  it('asks how a long closed session continues with three radio cards', async () => {
    const lines = Array.from({ length: 12 }, (_, i) => ({ text: `câu ${i}`, tone: 'user' as const }));
    const { fixture, el, chat } = await setup(run({ restored: true, status: 'done', task: true, perm: 'ask', place: 'direct', lines }));
    fixture.detectChanges();
    const modes = Array.from(el.querySelectorAll<HTMLButtonElement>('.rs-mode'));
    expect(modes.map((m) => m.querySelector('b')!.textContent)).toEqual(['Nối lại', 'Thu gọn trước', 'Bắt đầu mới']);
    expect(modes[2].getAttribute('aria-checked')).toBe('true');
    expect(modes[2].querySelector('.rs-tag')?.textContent).toBe('Gợi ý');
    expect(el.querySelector('.rs-turns')?.textContent?.trim()).toBe('13 lượt · dài');
    modes[1].click();
    fixture.detectChanges();
    expect(chat.resumeMode()).toBe('compact');
    expect(modes[1].getAttribute('aria-checked')).toBe('true');
  });

  it('names the model after the agent', async () => {
    const { fixture, el, chat } = await setup(run());
    chat.agents.setPref('claude', { model: 'opus-x' });
    fixture.detectChanges();
    expect(textOf(el, 'tg-agent-menu button')).toBe('Claude · opus-x');
    expect(el.querySelector('.cx-row tg-agent-menu button')!.getAttribute('aria-label')).toBe('Claude Code, opus-x');
  });

  it('keeps the menus as they were', async () => {
    const { fixture, el } = await setup(run());
    el.querySelector<HTMLButtonElement>('tg-perm-menu button')!.click();
    fixture.detectChanges();
    expect(el.querySelector('.perm-pop')?.textContent).toContain('Tự làm');
  });

  it('shows the stop key as esc in the status strip', async () => {
    const { el } = await setup(run({ status: 'running' }));
    const tray = el.querySelector('.cx-tray')!;
    expect(tray.textContent).not.toContain('Esc để dừng');
    expect(tray.querySelector('kbd')?.textContent?.trim()).toBe('esc');
    expect(tipOf(el, '.cx-send.stop')).toBe('Dừng (Esc)');
  });
});
