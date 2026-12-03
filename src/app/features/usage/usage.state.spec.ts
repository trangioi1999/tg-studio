import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { UsageRow } from '../../core/protocol';
import { setLang } from '../../i18n/translate';
import { RunsService } from '../../services/runs/runs.service';
import { Run } from '../../services/runs/run';
import { UsageState, rangeDays } from './usage.state';

const now = Date.now();
const row = (id: string, cost: number, over: Partial<UsageRow> = {}): UsageRow => ({
  id, agent: 'claude', prompt: `${id} request\nmore`, startedAt: now - 60_000, endedAt: now, status: 'done', group: null,
  usage: { inputTokens: 300, cachedInputTokens: 700, outputTokens: 50, costUsd: cost, source: 'reported', cumulative: true }, ...over,
});
const run = (id: string, over: Partial<Run>): Run => ({
  id, agent: 'claude', prompt: 'p', cwd: '/w/tg-studio', startedAt: now, endedAt: null, status: 'idle', lines: [], usage: null, exitCode: null, restored: true,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/w/tg-studio', scope: null, waits: [], plan: [], progress: null, perm: 'ask', ...over,
});

class Backend extends MockBackend {
  rows: UsageRow[] = [];
  override async usageReport() { return this.rows; }
}

describe('UsageState (board Usage)', () => {
  afterEach(() => { setLang('vi'); TestBed.resetTestingModule(); });

  it('ranges cover today, 7 and 14 days, and the calendar month so far', () => {
    const dec3 = new Date(2026, 11, 3, 15).getTime();
    expect(['today', '7', '14', 'month'].map((r) => rangeDays(r as never, dec3))).toEqual([1, 7, 14, 3]);
  });

  it('gathers runs by conversation, children with their parent, and ranks by cost', async () => {
    setLang('en');
    const backend = new Backend();
    backend.rows = [
      row('a1', 1.0), row('a2', 0.25, { agent: 'codex' }), row('c1', 0.12),
      row('b1', 0.4, { group: 'g' }), row('b2', 0.3, { group: 'g', agent: 'gemini' }),
      row('k1', 0.2, { agent: 'kiro', usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0.2, source: 'reported', cumulative: true } }),
    ];
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }, UsageState] });
    TestBed.inject(RunsService).runs.set([run('a1', { thread: 'A' }), run('a2', { thread: 'A', agent: 'codex' }), run('c1', { thread: 'A', parent: 'a1' })]);
    const use = TestBed.inject(UsageState);
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
    const list = use.conversations();
    expect(list.map((c) => c.key)).toEqual(['A', 'g', 'k1']);
    const a = list[0];
    expect(a).toMatchObject({ title: 'a1 request', project: 'tg-studio', agents: ['claude', 'codex'], subs: 1, open: 'a2', width: 100 });
    expect(a.cost).toBeCloseTo(1.37);
    expect(use.convoCache(a)).toBe('70%');
    expect(use.convoMeta(list[1])).toContain('2 in parallel');
    expect(use.convoCache(list[2])).toBe('—');
  });
});
