import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../../core/backend';
import { MockBackend } from '../../../core/mock/mock-backend';
import { AgentId, ContextUsage, LimitWindow } from '../../../core/protocol';
import { Run } from '../../../services/runs/run';
import { RunsService } from '../../../services/runs/runs.service';
import { AgentsService } from '../../../services/agents/agents.service';
import { WorkspaceService } from '../../../services/workspace.service';
import { AgentPanel } from '../agent-panel';
import { contextRows, resetText } from './context-panel';
import { setLang } from '../../../i18n/translate';

const NOW = new Date(2026, 10, 30, 10, 0).getTime();
const context: ContextUsage = { used: 56_700, size: 1_000_000, percent: 5.67, source: 'claude' };
const run = (agent: AgentId): Run => ({
  id: 'r1', agent, prompt: 'p', cwd: '/demo', startedAt: 1, endedAt: null, status: 'idle', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/demo', scope: null, waits: [], plan: [], progress: null, context,
});
const win = (id: string, utilization: number, resetsAt: number | null = null, extra: Partial<LimitWindow> = {}): LimitWindow =>
  ({ id, utilization, resetsAt, status: null, ...extra });

async function open(agent: AgentId, windows: LimitWindow[] | null) {
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
  await TestBed.inject(AgentsService).refresh();
  await TestBed.inject(WorkspaceService).setFolder('/demo');
  const runs = TestBed.inject(RunsService);
  runs.runs.set([run(agent)]);
  runs.selectedId.set('r1');
  runs.now.set(NOW);
  runs.limits.set(windows ? { [agent]: { agent, windows, at: NOW } } : {});
  const fixture = TestBed.createComponent(AgentPanel);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  el.querySelector<HTMLButtonElement>('.ctx-chip')!.click();
  fixture.detectChanges();
  return el.querySelector('.ctx-panel')!;
}

const rows = (panel: Element) => Array.from(panel.querySelectorAll('.ctx-limit')).map((r) => Array.from(r.querySelector('.ctx-limit-head')!.children).map((c) => c.textContent!.trim()).join(' '));

describe('context panel limits', () => {
  afterEach(() => localStorage.removeItem('tg.repo'));

  it('shows the 5-hour and weekly limits below the breakdown', async () => {
    const panel = await open('claude', [win('five_hour', 0.08, NOW + (2 * 60 + 14) * 60_000), win('seven_day', 0.18, NOW + 3 * 86_400_000)]);
    expect(rows(panel)).toEqual(['Hạn mức 5 giờ 8%', 'Hạn mức 1 tuần 18%']);
    expect(panel.querySelector('.ctx-limits')!.textContent).toContain('Đặt lại sau 2 giờ 14 phút');
    expect(panel.querySelector<HTMLElement>('.ctx-limit-bar i')!.style.width).toBe('8%');
  });

  it('names Kiro\'s window by the month', async () => {
    const panel = await open('kiro', [win('monthly', 0.17, null, { used: 334.17, limit: 2000, plan: 'Kiro Pro+' }), win('bonus', 0)]);
    expect(rows(panel)).toEqual(['Hạn mức tháng 17%']);
  });

  it('has no limits block without limits (Gemini)', async () => {
    const panel = await open('gemini', null);
    expect(panel.querySelector('.ctx-limits')).toBeNull();
  });

  it('has no limits block when only unknown windows are known', async () => {
    const panel = await open('claude', [win('seven_day_opus', 0.2)]);
    expect(panel.querySelector('.ctx-limits')).toBeNull();
  });
});

describe('resetText', () => {
  it('counts down within a day', () => {
    expect(resetText(NOW + (2 * 60 + 14) * 60_000, NOW)).toBe('Đặt lại sau 2 giờ 14 phút');
    expect(resetText(NOW + 5 * 60_000, NOW)).toBe('Đặt lại sau 5 phút');
  });
  it('names the day further out', () => {
    // 30/11/2026 is a Monday; the next day at 09:00 is Tuesday.
    expect(resetText(new Date(2026, 11, 1, 9, 0).getTime() + 86_400_000 * 7, NOW)).toBe('Đặt lại thứ Ba, 09:00');
  });
  it('speaks English when the app does', () => {
    setLang('en');
    try {
      expect(resetText(NOW + (2 * 60 + 14) * 60_000, NOW)).toBe('Resets in 2 h 14 min');
      expect(resetText(new Date(2026, 11, 1, 9, 0).getTime() + 86_400_000 * 7, NOW)).toBe('Resets Tuesday, 09:00');
    } finally {
      setLang('vi');
    }
  });
  it('says when the window already reset', () => {
    expect(resetText(NOW - 1, NOW)).toBe('Đã đặt lại, chờ số mới');
  });
});

describe('contextRows', () => {
  const claude: ContextUsage = {
    used: 40_000, size: 200_000, percent: 20, source: 'claude', since: 3_000,
    categories: [
      { id: 'messages', name: 'Messages', tokens: 20_000, kind: 'used' },
      { id: 'mcp_tools', name: 'MCP tools', tokens: 2_000, kind: 'used' },
      { id: 'mcp_tools_deferred', name: 'MCP tools (deferred)', tokens: 1_300, kind: 'deferred' },
      { id: 'free_space', name: 'Free space', tokens: 140_000, kind: 'free' },
      { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: 20_000, kind: 'buffer' },
    ],
    mcpTools: [{ server: 'tg-bridge', count: 3, tokens: 2_000 }],
  };

  it('keeps Claude Code\'s order and carves "since last update" out of the messages', () => {
    const rows = contextRows(claude);
    expect(rows.map((r) => r.kind)).toEqual(['used', 'used', 'since', 'buffer', 'free', 'deferred']);
    expect(rows[0].tokens).toBe(17_000);
    expect(rows[2].tokens).toBe(3_000);
    expect(rows.reduce((n, r) => n + (r.kind === 'deferred' ? 0 : r.tokens), 0)).toBe(182_000);
  });

  it('gives deferred tools no share and links rows that have a list', () => {
    const rows = contextRows(claude);
    expect(rows.at(-1)!.pct).toBeNull();
    expect(rows[1].part).toBe('mcp');
    expect(rows[0].part).toBeNull();
  });

  it('shows what a total-only agent reports, and nothing for an agent that reports none', () => {
    const rows = contextRows({ used: 50_000, size: 200_000, percent: 25, source: 'acp', since: 5_000 });
    expect(rows.map((r) => [r.kind, r.tokens])).toEqual([['used', 45_000], ['since', 5_000], ['free', 150_000]]);
    expect(contextRows({ used: null, size: null, percent: 7, source: 'kiro' })).toEqual([]);
  });
});
