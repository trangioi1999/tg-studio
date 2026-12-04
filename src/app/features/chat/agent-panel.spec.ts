import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { RunsService } from '../../services/runs/runs.service';
import { AgentBackend } from '../../core/backend';
import { AgentsService } from '../../services/agents/agents.service';
import { MockBackend } from '../../core/mock/mock-backend';
import { AgentEvent, AgentId } from '../../core/protocol';
import { WorkspaceService } from '../../services/workspace.service';
import { AgentPanel } from './agent-panel';
import { ChatState } from './chat.state';
import { UiService } from '../../services/app/ui.service';
import { ThemeService } from '../../services/app/theme.service';
import { appError } from '../../shared/utils/errors';
import { setLang } from '../../i18n/translate';

class FakeBackend extends MockBackend {
  starts = 0;
  lastStart: { agent: AgentId; prompt: string; reuse: string | null; recap: string | null; thread?: string | null; place?: string | null; base?: string | null; approval?: string | null; fresh?: boolean; compact?: boolean } | null = null;
  startResult: (() => Promise<string>) | null = null;
  warms: [AgentId, string, string | null][] = [];
  /** Only the default accounts: these runs have no account of their own. */
  override listAccounts() {
    return Promise.resolve({ accounts: [], active: {} });
  }
  override warmTask(agent: AgentId, repo: string, scope: string | null) {
    this.warms.push([agent, repo, scope]);
    return Promise.resolve();
  }
  override startTask(agent: AgentId, prompt: string, repo: string, group: string | null = null, reuse: string | null = null, singleTurn = false, recap: string | null = null,
    thread: string | null = null, scope: string | null = null, prefs: unknown = null, place: string | null = null, base: string | null = null, approval: string | null = null, fresh = false, compact = false) {
    this.starts += 1;
    this.lastStart = { agent, prompt, reuse, recap, thread, place, base, approval, fresh, compact };
    return this.startResult ? this.startResult() : super.startTask(agent, prompt, repo, group, reuse, singleTurn, recap, thread, scope, prefs, place, base, approval);
  }
}

/** The protected members the composer is driven through. */
interface Composer {
  mode: { set(m: string): void };
  prompt: { (): string; set(p: string): void };
  error(): string | null;
  canRun(): boolean;
  sending(): boolean;
  send(): Promise<void>;
  onEnter(e: KeyboardEvent): void;
  threadRuns(): { prompt: string }[];
  dirtyWarning(): number | null;
  sendAnyway(): Promise<void>;
  needsGit(): string | null;
  blocked(): string | null;
  gitPlan(): { ignore: string[] } | null;
  planGit(): Promise<void>;
  prepareGit(): Promise<void>;
  pending(): { text: string } | null;
  addFiles(files: File[]): Promise<void>;
  resumeChoice(): { turns: number; long: boolean; recapTokens: number; canCompact: boolean } | null;
  resumeMode(): 'resume' | 'compact' | 'fresh' | null;
  resumeCard(): { long: boolean } | null;
  resumePick: { set(v: 'resume' | 'compact' | 'fresh' | null): void };
  attachments(): { name: string; image: boolean }[];
  removeAttachment(id: number): void;
  onPaste(e: ClipboardEvent): void;
}

async function setup() {
  localStorage.removeItem('tg.pipeline');
  const backend = new FakeBackend();
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  await TestBed.inject(AgentsService).refresh();
  await TestBed.inject(WorkspaceService).setFolder('/demo');
  // The composer's state lives in ChatState, provided by the panel.
  const panel = TestBed.createComponent(AgentPanel).debugElement.injector.get(ChatState) as unknown as Composer;
  return { backend, panel };
}

describe('AgentPanel composer', () => {
  afterEach(() => localStorage.removeItem('tg.repo'));

  it("starts a new chat with the project's own agent, place and draft branch", async () => {
    TestBed.resetTestingModule();
    localStorage.setItem('tg.projectDefaults', JSON.stringify({ '/demo': { agent: 'codex', place: 'draft', base: 'main' } }));
    try {
      const { backend, panel } = await setup();
      TestBed.tick();
      panel.prompt.set('sửa lỗi');
      await panel.send();
      expect(backend.lastStart).toMatchObject({ agent: 'codex', place: 'draft', base: 'main' });
    } finally {
      localStorage.removeItem('tg.projectDefaults');
    }
  });

  it('does not start twice while sending', async () => {
    const { backend, panel } = await setup();
    let finish!: (id: string) => void;
    backend.startResult = () => new Promise((resolve) => (finish = resolve));
    panel.prompt.set('sửa lỗi');
    const first = panel.send();
    expect(panel.canRun()).toBe(false);
    await panel.send();
    await vi.waitFor(() => expect(backend.starts).toBe(1));
    finish('run');
    await first;
    expect(panel.prompt()).toBe('');
    expect(panel.sending()).toBe(false);
  });

  async function withOpenSession() {
    const context = await setup();
    await TestBed.inject(RunsService).startTask('claude', 'câu đầu', '/demo');
    const run = TestBed.inject(RunsService).selected()!;
    await context.backend.respondPermission(run.id, `perm-${run.id}`, 'allow', false);
    await vi.waitFor(() => expect(TestBed.inject(RunsService).selected()?.status).toBe('idle'), { timeout: 3000 });
    TestBed.tick();
    return { ...context, run };
  }

  it('sends the next message into the open session without starting an agent', async () => {
    const { backend, panel, run } = await withOpenSession();
    backend.starts = 0;
    panel.prompt.set('câu hai');
    await panel.send();
    expect(backend.starts).toBe(0);
    await vi.waitFor(() => expect(TestBed.inject(RunsService).selected()?.lines.some((l) => l.tone === 'user' && l.text === 'câu hai')).toBe(true));
    expect(TestBed.inject(RunsService).selected()?.id).toBe(run.id);
  });

  it('starts a new session in the same draft when handing over to another agent', async () => {
    const { backend, panel, run } = await withOpenSession();
    backend.starts = 0;
    panel.prompt.set('@codex làm tiếp');
    await panel.send();
    expect(backend.starts).toBe(1);
    expect(backend.lastStart).toMatchObject({ agent: 'codex', prompt: 'làm tiếp', reuse: run.id });
    expect(backend.lastStart?.recap).toContain('câu đầu');
  });

  it('opens the session while the first message is typed, once per agent and folder', async () => {
    const { backend, panel } = await setup();
    const folder = TestBed.inject(WorkspaceService).folder();
    panel.prompt.set('s');
    TestBed.tick();
    panel.prompt.set('sửa lỗi');
    TestBed.tick();
    expect(backend.warms).toEqual([['claude', folder, null]]);
    panel.prompt.set('@codex sửa lỗi');
    TestBed.tick();
    expect(backend.warms.at(-1)).toEqual(['codex', folder, null]);
  });

  it('does not open a session ahead for a draft, a question or an open conversation', async () => {
    const { backend, panel } = await setup();
    (panel as unknown as { setPlace(p: string): void }).setPlace('draft');
    panel.prompt.set('sửa');
    TestBed.tick();
    (panel as unknown as { setPlace(p: string): void }).setPlace('direct');
    panel.mode.set('read');
    TestBed.tick();
    expect(backend.warms).toEqual([]);
  });

  it('does not open a session ahead when the conversation has one', async () => {
    const { backend, panel } = await withOpenSession();
    backend.warms = [];
    panel.prompt.set('câu hai');
    TestBed.tick();
    expect(backend.warms).toEqual([]);
  });

  it('does not send on Enter while an input method is composing, or on Shift+Enter', async () => {
    const { backend, panel } = await setup();
    panel.prompt.set('xin chào');
    panel.onEnter(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
    panel.onEnter(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(backend.starts).toBe(0);
    panel.onEnter(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() => expect(backend.starts).toBe(1));
  });

  it('warns once about uncommitted files before a new draft, then goes on', async () => {
    const { backend, panel } = await setup();
    await TestBed.inject(WorkspaceService).setFolder('/x/dirty');
    (panel as unknown as { setPlace(p: string): void }).setPlace('draft');
    panel.prompt.set('sửa');
    await panel.send();
    expect(backend.starts).toBe(0);
    expect(panel.dirtyWarning()).toBe(3);
    expect(panel.prompt()).toBe('sửa');
    await panel.sendAnyway();
    expect(backend.starts).toBe(1);
    expect(panel.dirtyWarning()).toBeNull();
  });

  it('does not warn about uncommitted files when the agent works in the folder itself', async () => {
    const { backend, panel } = await setup();
    await TestBed.inject(WorkspaceService).setFolder('/x/dirty');
    panel.prompt.set('sửa');
    await panel.send();
    expect(panel.dirtyWarning()).toBeNull();
    expect(backend.lastStart?.place).toBe('direct');
  });

  it('works in a plain folder as it is, and still sets up Git on request', async () => {
    const { panel } = await setup();
    const workspace = TestBed.inject(WorkspaceService);
    await workspace.setFolder('/x/nogit');
    // Like the CLIs, a folder without Git works as it is: directly, no prompt to initialise.
    expect(panel.needsGit()).toBeNull();
    expect(panel.blocked()).toBeNull();
    expect((panel as unknown as { effectivePlace(): string }).effectivePlace()).toBe('direct');
    // Git can still be set up on purpose.
    await panel.planGit();
    expect(panel.gitPlan()?.ignore).toContain('.env');
    expect(workspace.project()?.git).toBe('none');
    await panel.prepareGit();
    expect(workspace.project()?.git).toBe('ready');
    expect(panel.needsGit()).toBeNull();
    expect(panel.gitPlan()).toBeNull();
  });

  it('shows why Git could not be prepared', async () => {
    const { panel } = await setup();
    await TestBed.inject(WorkspaceService).setFolder('/x/nogit-noname');
    await panel.planGit();
    await panel.prepareGit();
    expect(panel.error()).toContain('tên và email');
    expect(panel.gitPlan()).not.toBeNull();
  });

  it('lets every agent take every permission; a question to Kiro runs in a throwaway draft', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { mode(): string; agent(): string; pickAgent(id: string): void; setPerm(p: string): void; readViaAcp(): boolean };
    p.setPerm('read');
    p.pickAgent('kiro');
    expect(p.mode()).toBe('read');
    expect(p.agent()).toBe('kiro');
    expect(p.readViaAcp()).toBe(true);
    p.prompt.set('dự án dùng gì?');
    await p.send();
    expect(backend.lastStart).toMatchObject({ agent: 'kiro', approval: 'deny', reuse: null });
    expect(TestBed.inject(RunsService).selected()?.perm).toBe('read');
  });

  it('starts code tasks in the current folder by default, or in a draft from the chosen branch', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { setPerm(p: string): void; setPlace(place: string, base?: string | null): void; sendAnyway(): Promise<void> };
    p.setPerm('auto');
    p.prompt.set('sửa tiêu đề');
    await p.send();
    expect(backend.lastStart).toMatchObject({ approval: 'auto', place: 'direct', base: null });
    TestBed.inject(RunsService).selectedId.set(null);
    p.setPlace('draft', 'develop');
    p.prompt.set('sửa footer');
    await p.send();
    if (p.dirtyWarning()) await p.sendAnyway();
    expect(backend.lastStart).toMatchObject({ approval: 'auto', place: 'draft', base: 'develop' });
  });

  it('keeps the agent and permission the user just picked while the run streams', async () => {
    const { panel } = await setup();
    const p = panel as unknown as Composer & { pickAgent(a: string): void; setPerm(p: string): void; chosen(): string; approval(): string };
    const runs = TestBed.inject(RunsService);
    p.prompt.set('sửa lỗi');
    await p.send();
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('running'));
    TestBed.tick(); // the composer has followed the new run
    const before = runs.selected()!.lines.length;
    p.pickAgent('codex');
    p.setPerm('auto');
    await vi.waitFor(() => expect(runs.selected()!.lines.length).toBeGreaterThan(before));
    TestBed.tick();
    expect([p.chosen(), p.approval()]).toEqual(['codex', 'auto']);
  });

  it('carries out a Chỉ hỏi plan in the same session once the user says yes', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { setPerm(p: string): void; perm(): string; actOnProposal(r: unknown): Promise<void> };
    const runs = TestBed.inject(RunsService);
    p.setPerm('read');
    p.prompt.set('đổi a.txt thành xin chào');
    await p.send();
    const question = runs.selected()!;
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('idle'), { timeout: 4000 });
    // ClaudeConn reports the plan-mode write as a tool call (`tool_call_of`).
    const plan = '# Đổi a.txt\n- Ghi đè thành xin chào';
    (backend as unknown as { emit(e: AgentEvent): void }).emit({ runId: question.id, agent: 'claude', kind: 'tool', line: null, usage: null, code: null, atMs: Date.now(),
      data: { sessionUpdate: 'tool_call', toolCallId: 'toolu_1', title: 'Write /Users/a/.claude/plans/doi-a.md', kind: 'edit', status: 'in_progress',
        rawInput: { file_path: '/Users/a/.claude/plans/doi-a.md', content: plan }, _meta: { claudeCode: { toolName: 'Write' } } } });
    TestBed.tick();
    expect(runs.runs().find((r) => r.id === question.id)?.proposal).toBe(plan);
    const set = vi.spyOn(backend, 'setApproval');
    const sent = vi.spyOn(backend, 'sendMessage');
    backend.starts = 0;
    await p.actOnProposal(runs.runs().find((r) => r.id === question.id));
    expect(p.perm()).toBe('ask');
    expect(set).toHaveBeenCalledWith(question.id, 'ask');
    expect(sent).toHaveBeenCalledWith(question.id, expect.stringContaining('Ghi đè thành xin chào'));
    expect(backend.starts).toBe(0);
    expect(runs.selected()?.thread).toBe(question.thread);
  });

  it('edits a Chỉ hỏi plan in the box, or carries it out in a new draft session', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { setPerm(p: string): void; perm(): string; editProposal(r: unknown): void; actOnProposal(r: unknown, where?: string): Promise<void> };
    const runs = TestBed.inject(RunsService);
    p.setPerm('read');
    p.prompt.set('đổi a.txt');
    await p.send();
    const question = runs.selected()!;
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('idle'), { timeout: 4000 });
    const r = { ...runs.runs().find((x) => x.id === question.id)!, proposal: '- step one' };
    const sent = vi.spyOn(backend, 'sendMessage');
    p.editProposal(r);
    expect(p.perm()).toBe('ask');
    expect(p.prompt()).toBe('Làm theo kế hoạch đã đề xuất:\n\n- step one');
    expect(sent).not.toHaveBeenCalled();
    const start = vi.spyOn(backend, 'startTask');
    await p.actOnProposal(r, 'draft');
    expect(sent).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledTimes(1);
    const args = start.mock.calls[0];
    expect(args[1]).toContain('- step one');
    expect(args[10]).toBe('draft');
    expect(args[12]).toBe('ask');
  });

  it('tells the agent to carry out the plan in Vietnamese even with the UI in English', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { setPerm(p: string): void; actOnProposal(r: unknown): Promise<void> };
    const runs = TestBed.inject(RunsService);
    p.setPerm('read');
    p.prompt.set('đổi a.txt');
    await p.send();
    const question = runs.selected()!;
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('idle'), { timeout: 4000 });
    const sent = vi.spyOn(backend, 'sendMessage');
    setLang('en');
    try {
      await p.actOnProposal({ ...runs.runs().find((r) => r.id === question.id)!, proposal: '- step one' });
    } finally {
      setLang('vi');
    }
    expect(sent).toHaveBeenCalledWith(question.id, 'Làm theo kế hoạch đã đề xuất:\n\n- step one');
  });

  it('continues a Codex question in its conversation, resuming the CLI session', async () => {
    const { backend, panel } = await setup();
    const calls: { thread: string | null | undefined; resumeFrom: string | null | undefined }[] = [];
    const start = backend.start.bind(backend);
    backend.start = (agent, prompt, cwd, thread, resumeFrom) => {
      calls.push({ thread, resumeFrom });
      return start(agent, prompt, cwd);
    };
    panel.mode.set('read');
    panel.prompt.set('@codex câu một');
    await panel.send();
    const runs = TestBed.inject(RunsService);
    const first = runs.selected()!;
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('done'), { timeout: 4000 });
    TestBed.tick();
    panel.prompt.set('@codex câu hai');
    await panel.send();
    expect(calls[1]).toEqual({ thread: first.thread, resumeFrom: first.id });
    expect(runs.selected()!.thread).toBe(first.thread);
    TestBed.tick();
    expect(panel.threadRuns().map((r) => r.prompt)).toEqual(['câu một', 'câu hai']);
  });

  it('asks Claude the next question in its open session', async () => {
    const { backend, panel } = await setup();
    panel.mode.set('read');
    panel.prompt.set('câu một');
    await panel.send();
    const runs = TestBed.inject(RunsService);
    const first = runs.selected()!;
    expect(backend.lastStart).toMatchObject({ agent: 'claude', approval: 'deny', place: 'direct' });
    expect(first.place).toBe('direct');
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('idle'), { timeout: 4000 });
    TestBed.tick();
    backend.starts = 0;
    panel.prompt.set('câu hai');
    await panel.send();
    expect(backend.starts).toBe(0);
    expect(runs.selected()!.id).toBe(first.id);
    await vi.waitFor(() => expect(runs.selected()!.lines.some((l) => l.tone === 'user' && l.text === 'câu hai')).toBe(true));
  });

  for (const folder of ['/demo-nogit', '/demo-nocommit']) {
    it(`asks Claude through its CLI where a code session cannot open (${folder})`, async () => {
      const { backend, panel } = await setup();
      await TestBed.inject(WorkspaceService).setFolder(folder);
      const calls: { agent: AgentId; resumeFrom: string | null | undefined }[] = [];
      const start = backend.start.bind(backend);
      backend.start = (agent, prompt, cwd, thread, resumeFrom) => {
        calls.push({ agent, resumeFrom });
        return start(agent, prompt, cwd);
      };
      const runs = TestBed.inject(RunsService);
      panel.mode.set('read');
      expect(panel.blocked()).toBeNull();
      panel.prompt.set('câu một');
      await panel.send();
      expect(panel.error()).toBeNull();
      expect(backend.starts).toBe(0);
      expect(calls).toEqual([{ agent: 'claude', resumeFrom: null }]);
      const first = runs.selected()!;
      expect(first.perm).toBe('read');
      await vi.waitFor(() => expect(['done', 'idle']).toContain(runs.selected()?.status), { timeout: 4000 });
      TestBed.tick();
      panel.prompt.set('câu hai');
      await panel.send();
      expect(backend.starts).toBe(0);
      expect(calls[1]).toEqual({ agent: 'claude', resumeFrom: first.id });
    });
  }

  it('shows the live tokens of a running turn in the status line', async () => {
    await setup();
    const fixture = TestBed.createComponent(AgentPanel);
    const runs = TestBed.inject(RunsService);
    await runs.start('claude', 'câu một', '/demo');
    const id = runs.selected()!.id;
    runs.runs.update((l) => l.map((r) => (r.id === id ? { ...r, status: 'running' as const, permissions: [], live: { inputTokens: null, outputTokens: 1500, estimated: true } } : r)));
    TestBed.tick();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.cx-tray')?.textContent).toContain('~1.5k token');
  });

  describe('composer block (phương án A)', () => {
    async function running() {
      await setup();
      const fixture = TestBed.createComponent(AgentPanel);
      const runs = TestBed.inject(RunsService);
      await runs.start('claude', 'câu một', '/demo');
      const id = runs.selected()!.id;
      const patch = (p: Record<string, unknown>) => {
        runs.runs.update((l) => l.map((r) => (r.id === id ? { ...r, ...p } : r)));
        TestBed.tick();
        fixture.detectChanges();
      };
      patch({ status: 'running', permissions: [] });
      return { fixture, runs, id, patch, el: fixture.nativeElement as HTMLElement };
    }

    it('approval_replaces_status_tray', async () => {
      const { el, patch } = await running();
      expect(el.querySelector('section.cx .cx-tray')?.textContent).toMatch(/\d+(s|m|:\d\d)/);
      expect(el.querySelector('.cx-approve')).toBeNull();
      patch({ permissions: [{ requestId: 'p1', toolCall: { title: 'Chạy bun test' }, options: [{ optionId: 'a', name: 'Allow', kind: 'allow_once' }, { optionId: 'r', name: 'Reject', kind: 'reject_once' }], rule: null }] });
      const card = el.querySelector('section.cx .cx-approve');
      expect(card?.textContent).toContain('Cho phép lần này');
      expect(el.querySelector('.cx-tray')).toBeNull();
      patch({ permissions: [] });
      expect(el.querySelector('.cx-approve')).toBeNull();
      expect(el.querySelector('.cx-tray')?.textContent).toMatch(/\d+(s|m|:\d\d)/);
    });

    it('sends with the cat-coloured button, and stops a running agent', async () => {
      const { el, runs, id, patch } = await running();
      const stop = vi.spyOn(runs, 'stop').mockResolvedValue(undefined as never);
      expect(el.querySelector('.cx-row .cx-send')?.getAttribute('aria-label')).toBe('Dừng (Esc)');
      (el.querySelector('.cx-send') as HTMLButtonElement).click();
      expect(stop).toHaveBeenCalledWith(id);
      patch({ status: 'idle' });
      expect(el.querySelector('.cx-send')?.getAttribute('aria-label')).toBe('Gửi (Enter)');
    });

    it('Esc closes an open agent window instead of stopping the agent; with it closed, Esc stops', async () => {
      const { runs, id } = await running();
      const ui = TestBed.inject(UiService);
      const stop = vi.spyOn(runs, 'stop').mockResolvedValue(undefined as never);
      const esc = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      ui.openAgentWindow(id);
      esc();
      expect(ui.agentWindow()).toBeNull();
      expect(stop).not.toHaveBeenCalled();
      esc();
      expect(stop).toHaveBeenCalledWith(id);
    });

    it('offers the first message as a plain send button before any run', async () => {
      await setup();
      const fixture = TestBed.createComponent(AgentPanel);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.cx-send[aria-label="Gửi (Enter)"]')).not.toBeNull();
    });

    it('keeps the cat inside the block, and the plus button in its button row', async () => {
      const { el } = await running();
      expect(el.querySelector('section.cx tg-dock-mascot')).not.toBeNull();
      expect(el.querySelector('.cx-row button[aria-label="Thêm tệp, lệnh hoặc skill"]')).not.toBeNull();
      expect(el.querySelector('.cx-row tg-agent-menu')).not.toBeNull();
      // Task runs block sending mid-turn, so the hint must not promise a queue.
      expect(el.querySelector('textarea#prompt')?.getAttribute('placeholder')).toBe('Agent đang chạy');
    });

    it('promises a follow-up only when sending is open mid-turn', async () => {
      const { fixture, el, patch } = await running();
      // A read-only run viewed with the code-task mode picked is not blocked, so a message goes through.
      patch({ task: false });
      fixture.debugElement.injector.get(ChatState).mode.set('task');
      patch({});
      expect(fixture.debugElement.injector.get(ChatState).blocked()).toBeNull();
      expect(el.querySelector('textarea#prompt')?.getAttribute('placeholder')).toBe('Nhắn thêm, agent đọc sau bước này…');
    });
  });

  it('waits for Claude\'s Chỉ hỏi answer before taking the next question', async () => {
    const { backend, panel } = await setup();
    const runs = TestBed.inject(RunsService);
    panel.mode.set('read');
    panel.prompt.set('câu một');
    await panel.send();
    const first = runs.selected()!;
    runs.runs.update((l) => l.map((r) => (r.id === first.id ? { ...r, status: 'running' as const } : r)));
    TestBed.tick();
    expect(first).toMatchObject({ task: true, perm: 'read' });
    panel.prompt.set('câu hai');
    expect(panel.blocked()).toContain('Agent đang trả lời');
    expect(panel.canRun()).toBe(false);
    backend.starts = 0;
    panel.onEnter(new KeyboardEvent('keydown', { key: 'Enter' }));
    await Promise.resolve();
    expect(backend.starts).toBe(0);
    expect(runs.selected()!.id).toBe(first.id);
    // Once it has answered, the box invites the next question to the same session.
    runs.runs.update((l) => l.map((r) => (r.id === first.id ? { ...r, status: 'idle' as const } : r)));
    TestBed.tick();
    expect((panel as unknown as { placeholder(): string }).placeholder()).toBe('Hỏi tiếp Claude Code');
  });

  it('changes the mode of Claude\'s open session instead of starting a new one', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { setPerm(p: string): void };
    const runs = TestBed.inject(RunsService);
    p.setPerm('read');
    p.prompt.set('câu một');
    await p.send();
    const first = runs.selected()!;
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('idle'), { timeout: 4000 });
    TestBed.tick();
    const set = vi.spyOn(backend, 'setApproval');
    backend.starts = 0;
    p.setPerm('ask');
    p.prompt.set('giờ sửa đi');
    await p.send();
    expect(set).toHaveBeenCalledWith(first.id, 'ask');
    expect(backend.starts).toBe(0);
    expect(runs.selected()!.id).toBe(first.id);
    expect(runs.selected()!.perm).toBe('ask');
    expect(runs.selected()!.lines.some((l) => l.text.includes('Đã mở phiên mới'))).toBe(false);
  });

  it('opens a new session, with a note, when the core keeps a throwaway question read-only', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { setPerm(p: string): void };
    const runs = TestBed.inject(RunsService);
    p.setPerm('read');
    p.prompt.set('câu một');
    await p.send();
    const first = runs.selected()!;
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('idle'), { timeout: 4000 });
    TestBed.tick();
    // What `set_approval` answers for a question in a throwaway draft (TG_CLAUDE_ACP=1). The UI
    // matches the code, not the words, so it holds in English as well.
    backend.setApproval = () => Promise.reject(appError('task.throwawayReadonly', 'Claude Code trả lời Chỉ hỏi trong một bản nháp tạm, sẽ bị xoá khi phiên kết thúc, nên phiên này không sửa code được. Hãy mở phiên mới.', { agent: 'Claude Code' }));
    const sent = vi.spyOn(backend, 'sendMessage');
    backend.starts = 0;
    p.setPerm('ask');
    p.prompt.set('giờ sửa đi');
    setLang('en');
    try {
      await p.send();
    } finally {
      setLang('vi');
    }
    expect(p.error()).toBeNull();
    expect(sent).not.toHaveBeenCalled();
    expect(backend.starts).toBe(1);
    expect(backend.lastStart).toMatchObject({ approval: 'ask', reuse: null, thread: first.thread });
    expect(backend.lastStart?.recap).toContain('câu một');
    const now = runs.selected()!;
    expect(now.id).not.toBe(first.id);
    expect(now.lines.some((l) => l.text === 'Đã mở phiên mới để cho phép sửa code')).toBe(true);
    expect(runs.runs().find((r) => r.id === first.id)?.perm).toBe('read');
  });

  it('opens a new session, with a note, when Codex leaves Chỉ hỏi', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { setPerm(p: string): void };
    const runs = TestBed.inject(RunsService);
    const set = vi.spyOn(backend, 'setApproval');
    p.setPerm('read');
    p.prompt.set('@codex câu một');
    await p.send();
    const first = runs.selected()!;
    // Codex's read-only CLI run ends `done`, its process gone.
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('done'), { timeout: 4000 });
    TestBed.tick();
    backend.starts = 0;
    p.setPerm('ask');
    p.prompt.set('@codex giờ sửa đi');
    await p.send();
    expect(set).not.toHaveBeenCalled();
    expect(backend.starts).toBe(1);
    const now = runs.selected()!;
    expect(now.id).not.toBe(first.id);
    expect(now.thread).toBe(first.thread);
    expect(backend.lastStart?.recap).toContain('câu một');
    expect(now.lines.some((l) => l.text === 'Đã mở phiên mới để cho phép sửa code')).toBe(true);
  });

  it('resumes Claude\'s question session when the open process has just closed', async () => {
    const { backend, panel } = await setup();
    const runs = TestBed.inject(RunsService);
    panel.mode.set('read');
    panel.prompt.set('câu một');
    await panel.send();
    const first = runs.selected()!;
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('idle'), { timeout: 4000 });
    TestBed.tick();
    backend.sendMessage = () => Promise.reject(appError('task.sessionClosed', 'Phiên này đã đóng.'));
    backend.starts = 0;
    panel.prompt.set('câu hai');
    setLang('en');
    try {
      await panel.send();
    } finally {
      setLang('vi');
    }
    expect(panel.error()).toBeNull();
    expect(backend.starts).toBe(1);
    expect(backend.lastStart).toMatchObject({ approval: 'deny', place: 'direct', reuse: first.id, thread: first.thread, prompt: 'câu hai' });
  });

  it('reloads a closed Claude question session, keeping its thread', async () => {
    const { backend, panel } = await setup();
    const runs = TestBed.inject(RunsService);
    panel.mode.set('read');
    panel.prompt.set('câu một');
    await panel.send();
    const first = runs.selected()!;
    await vi.waitFor(() => expect(runs.selected()?.status).toBe('idle'), { timeout: 4000 });
    runs.runs.update((l) => l.map((r) => (r.id === first.id ? { ...r, status: 'done' as const, restored: true } : r)));
    TestBed.tick();
    expect(panel.resumeChoice()).not.toBeNull();
    panel.resumePick.set('resume');
    panel.prompt.set('câu hai');
    await panel.send();
    expect(backend.lastStart).toMatchObject({ approval: 'deny', place: 'direct', reuse: first.id, thread: first.thread, recap: null });
  });

  it('keeps the prompt and shows why when a pipeline cannot start', async () => {
    const { backend, panel } = await setup();
    backend.startResult = () => Promise.reject(new Error('không tạo được worktree'));
    panel.mode.set('pipeline');
    panel.prompt.set('việc lớn');
    await panel.send();
    expect(panel.error()).toContain('không tạo được worktree');
    expect(panel.prompt()).toBe('việc lớn');
  });

  it('shows the message and clears the box before the agent has started', async () => {
    const { backend, panel } = await setup();
    let finish!: (id: string) => void;
    backend.startResult = () => new Promise((resolve) => (finish = resolve));
    panel.prompt.set('sửa lỗi đăng nhập');
    const sending = panel.send();
    await vi.waitFor(() => expect(backend.starts).toBe(1));
    expect(panel.prompt()).toBe('');
    expect(panel.pending()?.text).toBe('sửa lỗi đăng nhập');
    finish('run');
    await sending;
  });

  it('sends attached files as lines naming their saved paths, even with no words', async () => {
    const { backend, panel } = await setup();
    await panel.addFiles([new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' }), new File(['lỗi'], 'app.log')]);
    expect(panel.attachments().map((a) => a.image)).toEqual([true, false]);
    expect(panel.attachments()[0].name).toMatch(/^anh-\d{8}-\d{6}\.png$/);
    expect(panel.canRun()).toBe(true);
    await panel.send();
    const lines = backend.lastStart!.prompt.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^📎 .*attachments\/1\/anh-.*\.png$/);
    expect(lines[1]).toMatch(/^📎 .*\/app\.log$/);
    expect(panel.attachments()).toEqual([]);
  });

  it('keeps pasted text as text and refuses files over the limit by name', async () => {
    const { panel } = await setup();
    const prevented: string[] = [];
    const paste = (files: File[], text: string) => ({ clipboardData: { files, getData: () => text }, preventDefault: () => prevented.push(text) }) as unknown as ClipboardEvent;
    panel.onPaste(paste([], 'chỉ chữ'));
    panel.onPaste(paste([new File(['x'], 'a.png', { type: 'image/png' })], ''));
    await vi.waitFor(() => expect(panel.attachments()).toHaveLength(1));
    expect(prevented).toEqual(['']);
    const big = new File(['x'], 'to.zip');
    Object.defineProperty(big, 'size', { value: 26 * 1024 * 1024 });
    await panel.addFiles([big]);
    expect(panel.error()).toContain('to.zip (quá 25 MB)');
    expect(panel.attachments()).toHaveLength(1);
  });

  it('gives the attached files back with the words when the agent cannot start', async () => {
    const { backend, panel } = await setup();
    backend.startResult = () => Promise.reject(new Error('không chạy được'));
    panel.prompt.set('xem ảnh');
    await panel.addFiles([new File(['x'], 'b.png', { type: 'image/png' })]);
    await panel.send();
    expect(panel.prompt()).toBe('xem ảnh');
    expect(panel.attachments().map((a) => a.name)).toEqual(['b.png']);
  });

  it('asks how to go on once the conversation\'s session has closed, and starts fresh with a summary when told', async () => {
    const { backend, panel } = await setup();
    const runs = TestBed.inject(RunsService);
    const id = await runs.startTask('claude', 'câu đầu', '/demo', { approval: 'ask', place: 'direct' });
    // Still open: the next message goes into the live session, nothing to choose.
    runs.runs.update((all) => all.map((r) => (r.id === id ? { ...r, status: 'idle' as const } : r)));
    expect(panel.resumeChoice()).toBeNull();
    // Closed (the app restarted, or the session ended): reload it, or start fresh.
    runs.runs.update((all) => all.map((r) => (r.id === id ? { ...r, status: 'done' as const, restored: true } : r)));
    expect(panel.resumeChoice()).toMatchObject({ turns: 1, long: false });
    expect(panel.resumeMode()).toBe('resume');
    expect(panel.resumeCard()).toBeNull(); // short: no card, the next message just resumes
    panel.resumePick.set('fresh');
    panel.prompt.set('câu tiếp');
    await panel.send();
    expect(backend.lastStart).toMatchObject({ reuse: id, fresh: true, compact: false });
    expect(backend.lastStart!.recap).toContain('câu đầu');
  });

  it('compacts Claude\'s old session before the message when asked', async () => {
    const { backend, panel } = await setup();
    const runs = TestBed.inject(RunsService);
    const id = await runs.startTask('claude', 'câu đầu', '/demo', { approval: 'ask', place: 'direct' });
    runs.runs.update((all) => all.map((r) => (r.id === id ? { ...r, status: 'done' as const, restored: true } : r)));
    expect(panel.resumeChoice()?.canCompact).toBe(true);
    panel.resumePick.set('compact');
    panel.prompt.set('câu tiếp');
    await panel.send();
    expect(backend.lastStart).toMatchObject({ reuse: id, fresh: false, compact: true });
  });

  it('suggests starting fresh for a long closed conversation', async () => {
    const { panel } = await setup();
    const runs = TestBed.inject(RunsService);
    const id = await runs.startTask('claude', 'câu đầu', '/demo', { approval: 'ask', place: 'direct' });
    const lines = Array.from({ length: 12 }, (_, i) => ({ text: `câu ${i}`, tone: 'user' as const }));
    runs.runs.update((all) => all.map((r) => (r.id === id ? { ...r, status: 'done' as const, restored: true, lines } : r)));
    expect(panel.resumeChoice()?.long).toBe(true);
    expect(panel.resumeMode()).toBe('fresh');
    expect(panel.resumeCard()?.long).toBe(true);
  });

  it('gives the words back when the agent cannot start', async () => {
    const { backend, panel } = await setup();
    backend.startResult = () => Promise.reject(new Error('adapter không chạy'));
    panel.prompt.set('sửa lỗi đăng nhập');
    await panel.send();
    expect(panel.error()).toContain('adapter không chạy');
    expect(panel.prompt()).toBe('sửa lỗi đăng nhập');
    expect(panel.pending()).toBeNull();
  });

  it('offers the agent skills after "/" and inserts the picked one instead of sending', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & {
      onInput(box: { value: string; selectionStart: number }): void;
      onKeyDown(e: KeyboardEvent): void;
      cmdMenu(): { loading: boolean; groups: { group: string; items: { name: string }[] }[] } | null;
    };
    p.onInput({ value: '/rel', selectionStart: 4 });
    expect(p.cmdMenu()?.loading).toBe(true);
    await vi.waitFor(() => expect(p.cmdMenu()?.loading).toBe(false));
    expect(p.cmdMenu()?.groups.map((g) => g.group)).toEqual(['project']);
    p.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(p.prompt()).toBe('/release-notes ');
    expect(backend.starts).toBe(0);
    expect(p.cmdMenu()).toBeNull();
  });

  it('closes the skill list with Esc without sending', async () => {
    const { backend, panel } = await setup();
    const p = panel as unknown as Composer & { onInput(box: { value: string; selectionStart: number }): void; onKeyDown(e: KeyboardEvent): void; cmdMenu(): unknown };
    p.onInput({ value: '/', selectionStart: 1 });
    expect(p.cmdMenu()).not.toBeNull();
    p.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(p.cmdMenu()).toBeNull();
    expect(backend.starts).toBe(0);
  });

  it('keeps the skill list current from a live session', async () => {
    const { panel } = await setup();
    const agents = TestBed.inject(AgentsService);
    agents.setCommands('claude', '/demo', [{ name: 'moi', description: 'Skill vừa thêm', kind: 'skill', source: 'project', plugin: null, hint: null, insert: '/moi ' }]);
    const p = panel as unknown as Composer & { onInput(box: { value: string; selectionStart: number }): void; cmdMenu(): { groups: { items: { name: string }[] }[] } | null };
    p.onInput({ value: '/mo', selectionStart: 3 });
    expect(p.cmdMenu()?.groups.flatMap((g) => g.items.map((i) => i.name))).toEqual(['moi']);
  });
});

describe('sending, as the words fly up', () => {
  afterEach(() => {
    localStorage.removeItem('tg.repo');
    localStorage.removeItem('tg.motion');
    document.querySelectorAll('.cx-ghost').forEach((g) => g.remove());
  });

  async function sendWith(motion: 'full' | 'off') {
    localStorage.removeItem('tg.pipeline');
    const backend = new FakeBackend();
    // The agent never starts here, so the sent message stays pending.
    backend.startResult = () => new Promise(() => {});
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
    await TestBed.inject(AgentsService).refresh();
    await TestBed.inject(WorkspaceService).setFolder('/demo');
    TestBed.inject(ThemeService).motion.set(motion);
    const fixture = TestBed.createComponent(AgentPanel);
    fixture.detectChanges();
    const chat = fixture.debugElement.injector.get(ChatState);
    chat.prompt.set('xin chào');
    void chat.send();
    await vi.waitFor(() => expect(chat.pending()).not.toBeNull());
    fixture.detectChanges();
    await fixture.whenStable();
    const bubble = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('tg-pending-message .msg-user')!;
    return { fixture, bubble };
  }

  it('with motion off, the bubble is there at once and nothing flies', async () => {
    const { fixture, bubble } = await sendWith('off');
    expect(bubble.textContent).toContain('xin chào');
    expect(document.querySelector('.cx-ghost')).toBeNull();
    expect(bubble.classList.contains('cx-landing')).toBe(false);
    fixture.destroy();
  });

  it('with motion on, a copy flies to the bubble, which shows once it lands', async () => {
    const { fixture, bubble } = await sendWith('full');
    const ghost = document.querySelector<HTMLElement>('.cx-ghost');
    expect(ghost?.textContent).toBe('xin chào');
    expect(bubble.classList.contains('cx-landing')).toBe(true);
    await vi.waitFor(() => expect(document.querySelector('.cx-ghost')).toBeNull(), { timeout: 2000 });
    expect(bubble.classList.contains('cx-landing')).toBe(false);
    fixture.destroy();
  });
});

describe('a new conversation starts from Cài đặt › Agent defaults', () => {
  afterEach(() => { localStorage.removeItem('tg.chatDefaults'); localStorage.removeItem('tg.repo'); });

  it('reads permission and place, and skips the warm-up when it is off', async () => {
    localStorage.setItem('tg.chatDefaults', JSON.stringify({ perm: 'auto', place: 'draft', warm: false }));
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
    await TestBed.inject(AgentsService).refresh();
    await TestBed.inject(WorkspaceService).setFolder('/demo');
    const chat = TestBed.createComponent(AgentPanel).debugElement.injector.get(ChatState);
    expect(chat.perm()).toBe('auto');
    expect(chat.place()).toBe('draft');
    const warm = vi.spyOn(TestBed.inject(RunsService), 'warm');
    chat.setPlace('direct');
    chat.prompt.set('Sửa lỗi');
    TestBed.tick();
    expect(warm).not.toHaveBeenCalled();
  });

  it('Chỉ hỏi as default opens the composer in read mode', async () => {
    localStorage.setItem('tg.chatDefaults', JSON.stringify({ perm: 'read', place: 'direct', warm: true }));
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new FakeBackend() }] });
    await TestBed.inject(AgentsService).refresh();
    const chat = TestBed.createComponent(AgentPanel).debugElement.injector.get(ChatState);
    expect(chat.perm()).toBe('read');
  });
});

describe('AgentPanel · agent stopped (board States)', () => {
  it('a run that failed shows Tegi oops with how it ended and a way to its log', async () => {
    const backend = new FakeBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
    const fixture = TestBed.createComponent(AgentPanel);
    const runs = TestBed.inject(RunsService);
    runs.runs.set([{
      id: 'r1', agent: 'codex', prompt: 'p', cwd: '/demo', startedAt: 1000, endedAt: 13_000, status: 'failed', lines: [], usage: null, exitCode: 1, restored: false,
      task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/demo', scope: null, waits: [], plan: [], progress: null, perm: 'ask',
    }]);
    runs.selectedId.set('r1');
    fixture.detectChanges();
    const card = (fixture.nativeElement as HTMLElement).querySelector('.es[data-pose="error"]')!;
    expect(card.querySelector('.es-title')?.textContent).toBe('Agent đã dừng');
    expect(card.querySelector('.es-desc')?.textContent).toBe('Codex thoát với mã 1 sau 12s.');
    card.querySelector<HTMLButtonElement>('button')!.click();
    expect(TestBed.inject(UiService).logRun()).toBe('r1');
    TestBed.resetTestingModule();
  });
});
