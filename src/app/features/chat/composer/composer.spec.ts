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

const buttons = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>('.cx-row button'));
const tipOf = (el: HTMLElement, sel: string) => el.querySelector<HTMLElement>(`.cx-row ${sel}`)?.getAttribute('data-tip');
/** What a button shows besides its icon: a badge only. */
const shown = (b: HTMLElement) => {
  const copy = b.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.cx-badge').forEach((x) => x.remove());
  return copy.textContent!.trim();
};

describe('composer, icons only', () => {
  afterEach(() => localStorage.removeItem('tg.repo'));

  it('every button has a tooltip equal to its label and no words', async () => {
    const { el } = await setup(run());
    const all = buttons(el);
    expect(all.length).toBeGreaterThanOrEqual(5);
    for (const b of all) {
      const label = b.getAttribute('aria-label');
      expect(label, b.outerHTML).toBeTruthy();
      expect(b.getAttribute('data-tip')).toBe(label);
      expect(shown(b), b.outerHTML).toBe('');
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
      expect(tipOf(el, 'tg-perm-menu button')).toBe('Ask first');
      expect(tipOf(el, 'tg-place-menu button')).toBe('Current folder');
      expect(el.querySelector('textarea')!.getAttribute('placeholder')).toBe('Give an agent a task or ask it something');
      expect(el.querySelector('.chat-tab')!.textContent!.trim()).toBe('Chat');
    } finally {
      setLang('vi');
    }
    fixture.detectChanges();
    expect(tipOf(el, 'tg-perm-menu button')).toBe('Hỏi trước');
  });

  it('says who works, what it may do, where, and how full the context is', async () => {
    const { fixture, el, chat } = await setup(run());
    chat.setPerm('ask');
    fixture.detectChanges();
    expect(tipOf(el, '.cx-plus')).toBe('Thêm tệp, lệnh hoặc skill');
    expect(tipOf(el, 'tg-agent-menu button')).toMatch(/^Claude Code/);
    expect(tipOf(el, 'tg-perm-menu button')).toBe('Hỏi trước');
    expect(tipOf(el, 'tg-place-menu button')).toBe('Thư mục hiện tại');
    expect(tipOf(el, '.ctx-chip')).toBe('6%  56.7k / 1M');
    chat.setPerm('auto');
    chat.setPlace('draft', 'main');
    fixture.detectChanges();
    expect(tipOf(el, 'tg-perm-menu button')).toBe('Tự làm');
    expect(tipOf(el, 'tg-place-menu button')).toBe('Bản nháp từ main');
    chat.setPerm('read');
    fixture.detectChanges();
    expect(tipOf(el, 'tg-perm-menu button')).toBe('Chỉ hỏi');
  });

  it('names the model after the agent', async () => {
    const { fixture, el, chat } = await setup(run());
    chat.agents.setPref('claude', { model: 'opus-x' });
    fixture.detectChanges();
    expect(tipOf(el, 'tg-agent-menu button')).toBe('Claude Code, opus-x');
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
