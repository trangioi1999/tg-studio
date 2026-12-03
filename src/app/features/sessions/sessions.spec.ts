import { ResourceReport, UsageGroup } from '../../core/protocol';
import { Run } from '../../services/runs/run';
import { IDLE_LIMIT_MS, rootPids, sessionGroups } from './sessions';

const run = (over: Partial<Run>) => ({ id: 'r', agent: 'claude', prompt: 'Task', status: 'idle', permissions: [], restored: false, startedAt: 1000, endedAt: null, thread: 't', ...over }) as Run;
const group = (over: Partial<UsageGroup>): UsageGroup => ({ kind: 'run', runId: null, cpu: 1, memory: 100, processes: [{ pid: 1, parent: 0, name: 'x' } as never], ...over });
const report = (groups: UsageGroup[]) => ({ at: 0, cpu: 0, memory: 0, cores: 8, groups, webview: true }) as ResourceReport;

describe('sessionGroups', () => {
  it('splits live sessions into working and idle, leaving history and sub-agents out', () => {
    const g = sessionGroups([
      run({ id: 'a', status: 'running', turnAt: 5000, permissions: [{}] as never }),
      run({ id: 'b', status: 'idle', endedAt: 9000 }),
      run({ id: 'c', status: 'idle', endedAt: 2000 }),
      run({ id: 'd', status: 'idle', restored: true }),
      run({ id: 'e', status: 'running', parent: 'a' }),
      run({ id: 'a~1', status: 'running' }),
      run({ id: 'f', status: 'done' }),
    ], report([group({ runId: 'b', cpu: 3, memory: 400 })]), 10_000);
    expect(g.working.map((r) => [r.runId, r.since, r.needsYou])).toEqual([['a', 5000, true]]);
    expect(g.idle.map((r) => r.runId)).toEqual(['c', 'b']);
    const b = g.idle.find((r) => r.runId === 'b')!;
    expect([b.closesAt, b.cpu, b.memory, b.processes]).toEqual([9000 + IDLE_LIMIT_MS, 3, 400, 1]);
    expect(g.idle.find((r) => r.runId === 'c')!.cpu).toBeNull();
  });

  it('lists warm sessions and terminals from the resource report', () => {
    const g = sessionGroups([run({ thread: 't1', prompt: 'Fix login\nmore' })], report([
      group({ kind: 'warm' }), group({ kind: 'terminal', runId: 't1' }), group({ kind: 'terminal', runId: 'project:/a/demo' }),
    ]), 0);
    expect(g.warm).toHaveLength(1);
    expect(g.terminal.map((r) => r.title)).toEqual(['Fix login', 'demo']);
  });

  it('has no closing time when idle sessions never close', () => {
    expect(sessionGroups([run({ id: 'b', endedAt: 5 })], null, 10, null).idle[0].closesAt).toBeNull();
    expect(sessionGroups([run({ id: 'b', endedAt: 5 })], null, 10, 60_000).idle[0].closesAt).toBe(60_005);
  });

  it('kills only root processes of a group', () => {
    expect(rootPids({ processes: [{ pid: 2, parent: 1 }, { pid: 3, parent: 2 }, { pid: 9, parent: 1 }] as never })).toEqual([2, 9]);
  });
});
