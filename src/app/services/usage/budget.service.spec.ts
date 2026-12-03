import { vi } from 'vitest';
import { SettingKey } from '../../core/backend';
import { AgentEvent, UsageRow } from '../../core/protocol';
import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { BudgetService, parseBudgets } from './budget.service';
import { MockBackend } from '../../core/mock/mock-backend';
import { PRICE_HISTORY, costOf, estimateCost, priceAt } from './pricing';
import { RunsService } from '../runs/runs.service';
import { niceMax, toCsv } from './usage-report';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const usage = { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 1_000_000, costUsd: null, source: 'tokens' as const, cumulative: true };

describe('pricing history', () => {
  afterEach(() => PRICE_HISTORY.set([]));

  it('prices a run at what applied when it started', () => {
    PRICE_HISTORY.set([
      { agent: 'codex', model: '', cacheWrite: null, fromMs: 100, input: 1, cachedInput: 0.1, output: 4 },
      { agent: 'codex', model: '', cacheWrite: null, fromMs: 200, input: 2, cachedInput: 0.2, output: 8 },
      { agent: 'codex', model: '', cacheWrite: null, fromMs: 300, input: null, cachedInput: null, output: null },
    ]);
    expect(estimateCost('codex', usage, 50)).toBeNull();
    expect(estimateCost('codex', usage, 150)).toBe(5);
    expect(estimateCost('codex', usage, 250)).toBe(10);
    expect(estimateCost('codex', usage, 350)).toBeNull();
    expect(priceAt('gemini', 250)).toBeNull();
    expect(costOf('codex', { ...usage, costUsd: 0.3 }, 150)).toEqual({ usd: 0.3, source: 'reported' });
    expect(costOf('codex', usage, 150)).toEqual({ usd: 5, source: 'estimated' });
    expect(costOf('codex', usage, 350)).toEqual({ usd: null, source: 'unpriced' });
    expect(costOf('codex', null, 150)).toEqual({ usd: null, source: 'none' });
  });
});

describe('BudgetService', () => {
  it('stops a run over the per-task budget and blocks work past the daily one', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useClass: MockBackend }] });
    const runs = TestBed.inject(RunsService);
    const budget = TestBed.inject(BudgetService);
    await budget.load();
    await budget.saveBudgets({ perTask: 0.01, daily: null, monthly: null });
    // Mock Claude reports $0.04 for the task, before it ends.
    await runs.startTask('claude', 'đắt', '/repo');
    await wait(300);
    const r = runs.selected()!;
    await runs.respondPermission(r.id, r.permissions[0].requestId, 'allow', false);
    await wait(800);
    expect(runs.selected()!.status).toBe('stopped');
    expect(budget.notices().join()).toContain('ngân sách mỗi task');
    expect(budget.blockReason()).toBeNull();
    await budget.saveBudgets({ perTask: null, daily: 0.01, monthly: null });
    expect(budget.dailyLevel()).toBe('over');
    expect(budget.blockReason()).toContain('ngân sách ngày');
    await budget.saveBudgets({ perTask: -1, daily: 0, monthly: null });
    expect(budget.budgets()).toEqual({ perTask: null, daily: null, monthly: null });
  });

  it('stops each turn of a session that is over budget, and retries a stop that failed', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useClass: MockBackend }] });
    const runs = TestBed.inject(RunsService);
    const budget = TestBed.inject(BudgetService);
    await budget.load();
    await budget.saveBudgets({ perTask: 0.01, daily: null, monthly: null });
    const stop = vi.spyOn(runs, 'stop').mockResolvedValue();
    const run = { id: 's', agent: 'claude' as const, prompt: 'đắt', cwd: '/r', startedAt: Date.now(), endedAt: null, lines: [], exitCode: null,
      restored: false, task: true, permissions: [], lastMessage: '', group: null, thread: 's', project: '/r', scope: null, waits: [], plan: [], progress: null,
      usage: { ...usage, costUsd: 0.5, source: 'reported' as const } };
    const flushEffects = async () => { TestBed.tick(); await wait(0); };
    runs.runs.set([{ ...run, status: 'running', turnAt: 1 }]);
    await flushEffects();
    runs.runs.set([{ ...run, status: 'running', turnAt: 1, lines: [{ text: 'x', tone: 'text' }] }]);
    await flushEffects();
    expect(stop).toHaveBeenCalledTimes(1);
    // The user sends another message in the same session: that turn is over budget too.
    runs.runs.set([{ ...run, status: 'idle', turnAt: 1 }]);
    await flushEffects();
    runs.runs.set([{ ...run, status: 'running', turnAt: 2 }]);
    await flushEffects();
    expect(stop).toHaveBeenCalledTimes(2);
    // A stop that failed is tried again on the next update.
    stop.mockRejectedValueOnce(new Error('mất kết nối'));
    runs.runs.set([{ ...run, status: 'running', turnAt: 3 }]);
    await flushEffects();
    runs.runs.set([{ ...run, status: 'running', turnAt: 3, lines: [{ text: 'y', tone: 'text' }] }]);
    await flushEffects();
    expect(stop).toHaveBeenCalledTimes(4);
  });

  it('backfills only the unpriced past', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useClass: MockBackend }] });
    const budget = TestBed.inject(BudgetService);
    await budget.load();
    await budget.setPrice({ agent: 'codex', model: '', cacheWrite: null, input: 1, cachedInput: 0, output: 1 }, true);
    expect(estimateCost('codex', usage, 1)).toBe(2);
    // A later backfill must not rewrite the period that already had a price.
    await budget.setPrice({ agent: 'codex', model: '', cacheWrite: null, input: 5, cachedInput: 0, output: 5 }, true);
    expect(estimateCost('codex', usage, 1)).toBe(2);
    expect(estimateCost('codex', usage, Date.now() + 1)).toBe(10);
    PRICE_HISTORY.set([]);
  });

  it('parses saved budgets defensively', () => {
    expect(parseBudgets('{"perTask":2,"daily":"x","monthly":150}')).toEqual({ perTask: 2, daily: null, monthly: 150 });
    expect(parseBudgets('not json')).toEqual({ perTask: null, daily: null, monthly: null });
  });
});

describe('usage screen helpers', () => {
  it('rounds the axis to 1, 2 or 5 × 10ⁿ', () => {
    expect([0, 0.03, 0.4, 7, 12, 260].map(niceMax)).toEqual([0, 0.05, 0.5, 10, 20, 500]);
  });

  it('writes CSV with escaping and the cost source', () => {
    const csv = toCsv([{ id: 'a', agent: 'claude', prompt: 'Sửa "lỗi", rồi\nchạy', startedAt: Date.UTC(2026, 10, 4), endedAt: null, status: 'done', group: null,
      usage: { inputTokens: 1, cachedInputTokens: 2, outputTokens: 3, costUsd: 0.5, source: 'reported', cumulative: true } }]);
    const [head, line] = csv.split('\r\n');
    expect(head).toBe('started_at,agent,status,prompt,input_tokens,cached_input_tokens,output_tokens,cost_usd,cost_source');
    expect(line).toBe('2026-11-04T00:00:00.000Z,claude,done,"Sửa ""lỗi"", rồi\nchạy",1,2,3,0.500000,reported');
  });
});

describe('BudgetService over time', () => {
  class Counting extends MockBackend {
    reports = 0;
    rows: UsageRow[] = [];
    override async usageReport(_since: number) {
      this.reports += 1;
      return this.rows;
    }
    override async getSetting(key: SettingKey) {
      return key === 'budgets' ? JSON.stringify({ perTask: null, daily: 1 }) : null;
    }
  }
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    TestBed.tick();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  afterEach(() => vi.useRealTimers());

  it('stops blocking at midnight without any new run', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date(2026, 10, 5, 23, 59, 30));
    const backend = new Counting();
    const usage = { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, costUsd: 2, source: 'reported' as const, cumulative: true };
    backend.rows = [{ id: 'old', agent: 'claude', prompt: 'p', startedAt: Date.now() - 1000, endedAt: Date.now(), status: 'done', group: null, usage }];
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
    const service = TestBed.inject(BudgetService);
    await settle();
    expect(service.blockReason()).toContain('ngân sách ngày');
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(service.todayCost()).toBe(0);
    expect(service.blockReason()).toBeNull();
  });

  it('does not reload history for every log line', async () => {
    const backend = new Counting();
    let emit!: (e: AgentEvent) => void;
    backend.onEvent = async (h) => { emit = h; return () => {}; };
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
    TestBed.inject(BudgetService);
    const event = (over: Partial<AgentEvent>): AgentEvent => ({ runId: 'r', agent: 'codex', kind: 'log', line: 'x', usage: null, code: null, atMs: Date.now(), data: null, ...over });
    await settle();
    emit(event({ kind: 'started', line: 'bắt đầu' }));
    await settle();
    const before = backend.reports;
    for (let i = 0; i < 20; i++) { emit(event({})); await settle(); }
    expect(backend.reports).toBe(before);
    emit(event({ kind: 'exit', code: 0, line: null }));
    await settle();
    expect(backend.reports).toBeGreaterThan(before);
  });
});
