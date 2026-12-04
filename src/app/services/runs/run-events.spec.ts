import { AgentEvent } from '../../core/protocol';
import { Run } from './run';
import { applyEvent, applyLimits } from './run-events';
import { lineText } from '../../features/chat/conversation/describe-line';
import { setLang } from '../../i18n/translate';

const run = (over: Partial<Run> = {}): Run => ({
  id: 'r', agent: 'claude', prompt: 'p', cwd: '/a', startedAt: 1, endedAt: null, status: 'running', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [{ from: 1, to: null }], plan: [], progress: null, ...over,
});
const ev = (over: Partial<AgentEvent>): AgentEvent => ({ runId: 'r', agent: 'claude', kind: 'log', line: null, usage: null, code: null, atMs: 9, data: null, ...over });

describe('applyEvent', () => {
  it('records each question\'s time and tokens, whether usage comes before or after turn_end', () => {
    const u = (input: number, output: number) => ({ inputTokens: input, cachedInputTokens: 0, outputTokens: output, costUsd: null, source: 'tokens' as const, cumulative: true });
    const go = (r: Run, e: Partial<AgentEvent>) => applyEvent(r, ev(e), { stopping: false }).run;
    let r = go(run({ waits: [] }), { kind: 'usage', usage: u(100, 10), atMs: 5 });
    r = go(r, { kind: 'turn_end', atMs: 21, data: { status: 'done' } });
    expect(r.turnStats?.[0]).toEqual({ usage: u(100, 10), ms: 20 });
    r = go(r, { kind: 'user', line: 'tiếp', atMs: 30 });
    r = go(r, { kind: 'turn_end', atMs: 40, data: { status: 'done' } });
    r = go(r, { kind: 'usage', usage: u(160, 25), atMs: 41 });
    expect(r.turnStats?.[1]).toEqual({ ms: 10, usage: u(60, 15) });
    expect(r.turnStats?.[0].usage?.inputTokens).toBe(100);
  });

  it('keeps the last live count for agents that send no usage', () => {
    const live = { inputTokens: null, outputTokens: 7, estimated: true };
    const r = applyEvent(run({ live }), ev({ kind: 'exit', code: 0, atMs: 9 }), { stopping: false }).run;
    expect(r.turnStats?.[0]).toEqual({ ms: 8, live });
  });

  it('ends a turn the user stopped as stopped, and asks to forget tools and reload limits', () => {
    const { run: next, effects } = applyEvent(run(), ev({ kind: 'turn_end', data: { status: 'done' } }), { stopping: true });
    expect(next).toMatchObject({ status: 'idle', lastTurn: 'stopped', endedAt: 9, waits: [{ from: 1, to: 9 }] });
    expect(effects).toEqual([{ kind: 'forget' }, { kind: 'limits' }]);
  });

  it('reports what the core said over the stop flag when a session exits', () => {
    expect(applyEvent(run(), ev({ kind: 'exit', code: 1, data: { status: 'failed' } }), { stopping: true }).run.status).toBe('failed');
    expect(applyEvent(run(), ev({ kind: 'exit', code: null }), { stopping: true }).run.status).toBe('stopped');
    expect(applyEvent(run(), ev({ kind: 'exit', code: 0 }), { stopping: false }).run.status).toBe('done');
  });

  it('keeps adapter resume notes and the app\'s own progress notes out of the warnings', () => {
    const tone = (line: string) => applyEvent(run({ lines: [] }), ev({ kind: 'stderr', line }), { stopping: false }).run.lines.at(-1)?.tone;
    expect(tone('[session/query] sessionId=6eaa resume=6eaa phase=start')).toBe('muted');
    expect(tone('[session/query] sessionId=6eaa22a0 resume=6eaa22a0-8066')).toBe('muted');
    expect(tone('Đang chuẩn bị adapter. Lần đầu có thể mất vài phút để tải.')).toBe('muted');
    expect(tone('Error: spawn claude ENOENT')).toBe('error');
  });

  it('progress_updates_live_tokens', () => {
    const live = { inputTokens: 120, outputTokens: 12, estimated: false };
    const { run: next } = applyEvent(run(), ev({ kind: 'progress', data: { ...live } }), { stopping: false });
    expect(next.live).toEqual(live);
    expect(applyEvent(next, ev({ kind: 'turn_end', data: { status: 'done' } }), { stopping: false }).run.live).toBeNull();
    expect(applyEvent(next, ev({ kind: 'exit', code: 0 }), { stopping: false }).run.live).toBeNull();
    expect(applyEvent(next, ev({ kind: 'user', line: 'tiếp' }), { stopping: false }).run.live).toBeNull();
  });

  it('keeps cache reads apart in the live count', () => {
    const live = { inputTokens: 1200, cachedInputTokens: 2000, outputTokens: 40, estimated: false };
    expect(applyEvent(run(), ev({ kind: 'progress', data: { ...live } }), { stopping: false }).run.live).toEqual(live);
  });

  it('starts each Claude question from the account\'s 5-hour reading', () => {
    const limits = { agent: 'claude' as const, windows: [{ id: 'five_hour', utilization: 0.5, resetsAt: 1000, status: null }], at: 1 };
    const quota = { start: 0.5, reset: 1000, carried: 0, last: null };
    const started = applyEvent(run({ status: 'idle' }), ev({ kind: 'started' }), { stopping: false, limits }).run;
    expect(started.turnStats?.[0].quota).toEqual(quota);
    const next = applyEvent(started, ev({ kind: 'user', line: 'tiếp' }), { stopping: false, limits }).run;
    expect(next.turnStats?.[1].quota).toEqual(quota);
    expect(applyEvent(run(), ev({ kind: 'user', line: 'tiếp' }), { stopping: false }).run.turnStats?.[1]).toBeUndefined();
    const codex = applyEvent(run({ agent: 'codex' }), ev({ agent: 'codex', kind: 'user', line: 'x' }), { stopping: false, limits: { ...limits, agent: 'codex' } }).run;
    expect(codex.turnStats?.[1]).toBeUndefined();
  });

  it('moves the running question\'s quota on its own run\'s limits, not after it ended', () => {
    const w = (u: number) => [{ id: 'five_hour', utilization: u, resetsAt: 1000, status: null }];
    const r = run({ turnStats: { 0: { quota: { start: 0.4, reset: 1000, carried: 0, last: null } } } });
    expect(applyLimits(r, w(0.43)).turnStats?.[0].quota?.last).toBe(0.43);
    expect(applyLimits({ ...r, status: 'idle' }, w(0.43))).toEqual({ ...r, status: 'idle' });
    expect(applyLimits(run(), w(0.43))).toEqual(run());
  });

  it('late_progress_does_not_revive_status', () => {
    const { run: next } = applyEvent(run({ status: 'idle' }), ev({ kind: 'progress', data: { inputTokens: null, outputTokens: 5, estimated: true } }), { stopping: false });
    expect(next.live ?? null).toBeNull();
    expect(next.status).toBe('idle');
  });

  it('context_event_sets_run_context', () => {
    const data = { used: 36800, size: 200000, percent: 18.4, source: 'claude' };
    expect(applyEvent(run(), ev({ kind: 'context', data }), { stopping: false }).run.context?.percent).toBe(18.4);
  });

  it('context_event_counts_growth_and_notices_compaction', () => {
    const at = (used: number, atMs: number) => ev({ kind: 'context', atMs, data: { used, size: 200000, percent: used / 2000, source: 'claude' } });
    const first = applyEvent(run(), at(40000, 1), { stopping: false }).run;
    const grown = applyEvent(first, at(43000, 2), { stopping: false }).run;
    expect(grown.context?.since).toBe(3000);
    expect(grown.context?.compactedAt).toBeUndefined();
    const compacted = applyEvent(grown, at(12000, 3), { stopping: false }).run;
    expect([compacted.context?.since, compacted.context?.compactedAt]).toEqual([0, 3]);
    expect(applyEvent(compacted, at(14000, 4), { stopping: false }).run.context?.compactedAt).toBe(3);
  });

  it('keeps the credits Kiro reported next to its usage', () => {
    const usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0.04, source: 'reported' as const, cumulative: true };
    const first = applyEvent(run({ agent: 'kiro' }), ev({ agent: 'kiro', kind: 'usage', usage, data: { credits: 1, turnCredits: 0.32 } }), { stopping: false }).run;
    expect(first.credits).toEqual({ total: 1, turn: 0.32 });
    // A usage event without credits (tokens from the prompt result) keeps them.
    expect(applyEvent(first, ev({ agent: 'kiro', kind: 'usage', usage }), { stopping: false }).run.credits).toEqual({ total: 1, turn: 0.32 });
  });

  it('keeps the account the core picked, so the next message stays in the session (review: handoff, parallel, pipeline)', () => {
    const { run: r } = applyEvent(run({ id: 'h' }), ev({ runId: 'h', kind: 'started', line: 'x', data: { account: 'acc-1' } }), { parent: undefined, stopping: false });
    expect(r.account).toBe('acc-1');
    const { run: d } = applyEvent(run({ id: 'd', account: 'acc-2' }), ev({ runId: 'd', kind: 'started', line: 'x' }), { parent: undefined, stopping: false });
    expect(d.account).toBe('acc-2');
  });

  it('joins a delegated run to its parent\'s conversation', () => {
    const parent = run({ id: 'p', thread: 'tp', project: '/repo', scope: 'src', perm: 'auto' });
    const { run: child } = applyEvent(run({ id: 'c', thread: 'c', project: '' }), ev({ runId: 'c', kind: 'started', line: 'x', data: { parent: 'p' } }), { parent, stopping: false });
    expect(child).toMatchObject({ parent: 'p', thread: 'tp', project: '/repo', scope: 'src', perm: 'auto', place: 'draft', task: true });
  });

  it('takes the plan Claude\'s Chỉ hỏi writes to its plans folder from the tool call (ClaudeConn tool_call_of)', () => {
    const write = (path: string, extra: object = {}) => ({
      sessionUpdate: 'tool_call', toolCallId: 'toolu_1', title: `Write ${path}`, kind: 'edit', status: 'in_progress',
      rawInput: { file_path: path, content: '# Đổi a.txt\n\n- Ghi `xin chào`' }, _meta: { claudeCode: { toolName: 'Write' } },
      content: [{ type: 'diff', path, oldText: null, newText: '# Đổi a.txt' }], locations: [{ path }], ...extra,
    });
    const apply = (r: Run, data: object) => applyEvent(r, ev({ kind: 'tool', data: data as AgentEvent['data'] }), { stopping: false }).run;
    expect(apply(run({ perm: 'read' }), write('/Users/a/.claude/plans/doi-a.md')).proposal).toContain('xin chào');
    expect(apply(run({ perm: 'read' }), write('C:\\Users\\a\\.claude\\plans\\doi-a.md')).proposal).toContain('xin chào');
    // CLI 2.1.280+ may name the file `path`.
    expect(apply(run({ perm: 'read' }), write('/u/.claude/plans/x.md', { rawInput: { path: '/u/.claude/plans/x.md', content: 'Kế hoạch' } })).proposal).toBe('Kế hoạch');
    const exitPlan = { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'ExitPlanMode', kind: 'other', status: 'in_progress',
      rawInput: { plan: 'Bước 1' }, _meta: { claudeCode: { toolName: 'ExitPlanMode' } } };
    expect(apply(run({ perm: 'read' }), exitPlan).proposal).toBe('Bước 1');
    // Not while it may edit, not another agent, not another file; a later update keeps it.
    expect(apply(run({ perm: 'ask' }), write('/u/.claude/plans/x.md')).proposal).toBeFalsy();
    expect(apply(run({ perm: 'read', agent: 'codex' }), write('/u/.claude/plans/x.md')).proposal).toBeFalsy();
    expect(apply(run({ perm: 'read' }), write('/repo/src/a.ts')).proposal).toBeFalsy();
    const proposed = apply(run({ perm: 'read' }), write('/u/.claude/plans/x.md'));
    expect(apply(proposed, { sessionUpdate: 'tool_call_update', toolCallId: 'toolu_1', status: 'completed' }).proposal).toContain('xin chào');
  });

  it('hands tool tracking, agent commands and handoffs to the service as effects', () => {
    expect(applyEvent(run(), ev({ kind: 'tool', data: { toolCallId: 't1', title: 'Đọc a.ts' } }), { stopping: false }).effects)
      .toEqual([{ kind: 'track', update: { toolCallId: 't1', title: 'Đọc a.ts' }, at: 9 }]);
    expect(applyEvent(run(), ev({ kind: 'commands', data: { commands: [{ name: 'review' }] } }), { stopping: false }).effects)
      .toEqual([{ kind: 'commands', list: [{ name: 'review' }] }]);
    const { effects } = applyEvent(run(), ev({ kind: 'bridge', line: '◆', data: { tool: 'handoff_to', id: 'h', agent: 'codex', task: 'Viết test', files: ['a.ts', 3] } }), { stopping: false });
    expect(effects).toEqual([{ kind: 'handoff', handoff: { id: 'h', runId: 'r', from: 'claude', agent: 'codex', task: 'Viết test', files: ['a.ts'], at: 9 } }]);
  });

  it('context_event_is_validated', () => {
    const at = (data: AgentEvent['data'], base?: Run) => applyEvent(base ?? run(), ev({ kind: 'context', data }), { stopping: false }).run;
    const good = at({ source: 'kiro', used: 'x', size: null, percent: 7 });
    expect(good.context).toMatchObject({ source: 'kiro', used: null, size: null, percent: 7 });
    expect(at({ source: 'acp', used: null, size: null, percent: Number.NaN }).context?.percent).toBeNull();
    // Without a source the event is ignored and the old reading stays.
    expect(at({ used: 1, size: 2, percent: 50 }, run({ context: good.context })).context).toBe(good.context);
  });
});

describe('core notes on stderr', () => {
  afterEach(() => setLang('vi'));

  it('follows the language when the core sends a code, and keeps the Vietnamese text', () => {
    const { run: next } = applyEvent(run(), ev({ kind: 'stderr', line: 'Đang chuẩn bị bản nháp: npm ci', data: { code: 'task.noteSetupRunning', params: { command: 'npm ci' } } }), { stopping: false });
    const line = next.lines.at(-1)!;
    expect(line.text).toBe('Đang chuẩn bị bản nháp: npm ci');
    setLang('en');
    expect(lineText(line)).toBe('Preparing the draft: npm ci');
  });

  it('shows a plain stderr line as it came', () => {
    const { run: next } = applyEvent(run(), ev({ kind: 'stderr', line: 'boom' }), { stopping: false });
    setLang('en');
    expect(lineText(next.lines.at(-1)!)).toBe('boom');
  });
});
