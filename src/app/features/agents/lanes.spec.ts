import { AgentEvent } from '../../core/protocol';
import { Run } from '../../services/runs/run';
import { applyEvent } from '../../services/runs/run-events';
import { ConsoleLine } from '../chat/conversation/describe-line';
import { laneRows } from './lanes';

const run = (over: Partial<Run> = {}): Run => ({
  id: 'r', agent: 'claude', prompt: 'p', cwd: '/a', startedAt: 1000, endedAt: null, status: 'running', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
});
const ev = (over: Partial<AgentEvent>): AgentEvent => ({ runId: 'r', agent: 'claude', kind: 'log', line: null, usage: null, code: null, atMs: 9, data: null, ...over });
const tool = (id: string, name: string, at?: number, end?: number): ConsoleLine => ({
  key: `tool:${id}`, label: name, text: `› ${name}${end !== undefined ? ' ✓' : ''}`, tone: 'tool', head: { name, arg: null },
  ...(at !== undefined ? { at } : {}), ...(end !== undefined ? { end } : {}),
});

describe('tool step times', () => {
  it('records when a tool call started and when it finished', () => {
    const meta = { claudeCode: { toolName: 'Read' } };
    let r = applyEvent(run(), ev({ kind: 'tool', atMs: 1000, data: { toolCallId: 'a', status: 'pending', _meta: meta } }), { stopping: false }).run;
    r = applyEvent(r, ev({ kind: 'tool', atMs: 2000, data: { toolCallId: 'a', status: 'in_progress' } }), { stopping: false }).run;
    r = applyEvent(r, ev({ kind: 'tool', atMs: 3000, data: { toolCallId: 'a', status: 'completed' } }), { stopping: false }).run;
    const line = r.lines.find((l) => l.key === 'tool:a');
    expect(line?.at).toBe(1000);
    expect(line?.end).toBe(3000);
  });
});

describe('laneRows', () => {
  it('labels a lane with the same word as the chat header', () => {
    expect(laneRows([run({ status: 'idle' })], 't', 2000).lanes[0].label).toBe('Xong');
    expect(laneRows([run({ permissions: [{}] as Run['permissions'] })], 't', 2000).lanes[0].label).toBe('Chờ duyệt');
  });
  it('a running lane only thinks when its run has really gone quiet', () => {
    const r = run({ lines: [{ key: 'm', text: 'Đang viết', tone: 'text' } as ConsoleLine] });
    const now = 1000 + 120_000;
    expect(laneRows([r], 't', now, { r: now - 1000 }).lanes[0].state).toBe('typing');
    expect(laneRows([r], 't', now).lanes[0].state).toBe('thinking');
  });
  it('puts children right after their parent, even a subagent listed first', () => {
    const runs = [
      run({ id: 'p~1', startedAt: 1500, parent: 'p' }),
      run({ id: 'child', startedAt: 2000, parent: 'p', agent: 'codex' }),
      run({ id: 'p', startedAt: 1000 }),
      run({ id: 'other', thread: 'x', startedAt: 500 }),
    ];
    const { lanes, from } = laneRows(runs, 't', 5000);
    expect(lanes.map((l) => l.runId)).toEqual(['p', 'p~1', 'child']);
    expect(lanes.map((l) => l.depth)).toEqual([0, 1, 1]);
    expect(lanes.map((l) => l.sub)).toEqual([false, true, false]);
    expect(from).toBe(1000);
  });

  it('nests a subagent under its parent by id when it has no parent field', () => {
    const { lanes } = laneRows([run({ id: 'p~1', startedAt: 900 }), run({ id: 'p', startedAt: 1000 })], 't', 5000);
    expect(lanes.map((l) => [l.runId, l.depth])).toEqual([['p', 0], ['p~1', 1]]);
  });

  it('turns tools into segments and merges neighbours of one kind', () => {
    const lines = [tool('1', 'Read', 1000, 1100), tool('2', 'Read', 1100, 1200), tool('3', 'Update', 1200, 1300), tool('4', 'Bash', 1300)];
    const [lane] = laneRows([run({ lines })], 't', 2000).lanes;
    expect(lane.segs).toEqual([
      { kind: 'read', at: 1000, end: 1200 },
      { kind: 'edit', at: 1200, end: 1300 },
      { kind: 'exec', at: 1300, end: null },
    ]);
  });

  it('shows approval waits as wait segments in time order', () => {
    const lines = [tool('1', 'Read', 1000, 1100), tool('2', 'Bash', 1500, 1600)];
    const [lane] = laneRows([run({ lines, waits: [{ from: 1200, to: 1400 }] })], 't', 2000).lanes;
    expect(lane.segs.map((s) => s.kind)).toEqual(['read', 'wait', 'exec']);
  });

  it('keeps at most 120 segments, the newest', () => {
    const lines = Array.from({ length: 300 }, (_, i) => tool(String(i), i % 2 ? 'Read' : 'Bash', 1000 + i * 10, 1005 + i * 10));
    const [lane] = laneRows([run({ lines })], 't', 10_000).lanes;
    expect(lane.segs.length).toBeLessThanOrEqual(120);
    expect(lane.segs.at(-1)?.at).toBe(1000 + 299 * 10);
  });

  it('draws nothing for lines without times but still names the last step', () => {
    const lines = [tool('1', 'Read'), tool('2', 'Bash')];
    const [lane] = laneRows([run({ lines, status: 'done', endedAt: 3000, restored: true })], 't', 9000).lanes;
    expect(lane.segs).toEqual([]);
    expect(lane.now).toContain('Bash');
    expect(lane.state).toBe('sleep');
  });

  it('ends the axis at now while a run is running, else at the last end', () => {
    expect(laneRows([run({ status: 'done', endedAt: 4000 }), run({ id: 'b', status: 'failed', endedAt: 6000 })], 't', 9000).to).toBe(6000);
    expect(laneRows([run({ status: 'done', endedAt: 4000 }), run({ id: 'b' })], 't', 9000).to).toBe(9000);
  });
});
