import { Run } from '../../../services/runs/run';
import { setLang } from '../../../i18n/translate';
import { agentRows, contextChips } from './progress-panel';
import { planDone, planStep } from '../plan/plan-card';

const run = (over: Partial<Run>): Run => ({
  id: 'lead', agent: 'claude', prompt: 'p', cwd: '/demo', startedAt: 1, endedAt: null, status: 'idle', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/demo', scope: null, waits: [], plan: [], progress: null, ...over,
});

describe('Progress tab', () => {
  beforeEach(() => setLang('en'));
  afterEach(() => setLang('vi'));

  it('lists the lead first, then what it delegated and its sub-agents, with their state', () => {
    const lead = run({ permissions: [{ requestId: 'x' } as never] });
    const rows = agentRows([
      run({ id: 'other', thread: 'u' }),
      run({ id: 'lead~1', parent: 'lead', startedAt: 3 }),
      run({ id: 'c1', agent: 'codex', parent: 'lead', prompt: 'Write tests', status: 'running', startedAt: 2 }),
      lead,
    ], lead);
    expect(rows.map((r) => [r.name, r.role, r.dot])).toEqual([
      ['Claude', 'lead · waiting for you', 'wait'],
      ['Codex', 'Write tests · working', 'run'],
      ['Claude', 'sub-agent · done', 'done'],
    ]);
  });

  it('gathers touched files, attachments, MCP servers and memory files once each', () => {
    const lead = run({
      prompt: 'Fix it\n📎 /tmp/att/shot.png',
      context: { used: 1, size: 2, percent: 50, source: 'claude', mcpTools: [{ server: 'tg-bridge', count: 3, tokens: 9 }],
        memoryFiles: [{ path: 'CLAUDE.md', tokens: 1 }, { path: '~/.claude/CLAUDE.md', tokens: 1 }] },
    });
    const chips = contextChips(lead, [lead, run({ id: 'c1' })], { lead: ['/demo/src/a.ts', '/demo/src/b.ts'], c1: ['/demo/src/a.ts'] });
    expect(chips.map((c) => `${c.kind}:${c.label}`)).toEqual([
      'file:a.ts', 'file:b.ts', 'attachment:shot.png', 'mcp:tg-bridge', 'memory:CLAUDE.md', 'memory:~/.claude/CLAUDE.md',
    ]);
  });

  it('counts the plan', () => {
    const plan = [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }, { content: 'c', status: 'pending' }];
    expect(planDone(plan)).toEqual({ done: 1, total: 3, pct: 33 });
    expect(plan.map(planStep)).toEqual(['done', 'now', 'todo']);
  });
});
