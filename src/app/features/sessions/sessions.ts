import { AgentId, ResourceReport, UsageGroup } from '../../core/protocol';
import { Run, turnStart } from '../../services/runs/run';
import { withoutAttachments } from '../../shared/utils/attachments';

/** The core's default for closing an idle session (`system::idle`); the user can change it. */
export const IDLE_LIMIT_MS = 30 * 60_000;
/** The choices `set_idle_limit` accepts, in minutes; 0 = never. */
export const IDLE_CHOICES = [5, 15, 30, 60, 0] as const;

export type SessionKind = 'working' | 'idle' | 'warm' | 'terminal';

export interface SessionRow {
  key: string;
  kind: SessionKind;
  runId: string | null;
  agent: AgentId | null;
  title: string;
  /** Running: since the current question. Idle: since its last turn ended. */
  since: number;
  needsYou: boolean;
  /** Idle only: when the core will close it. */
  closesAt: number | null;
  cpu: number | null;
  memory: number | null;
  processes: number;
}

export interface SessionGroups {
  working: SessionRow[];
  idle: SessionRow[];
  warm: SessionRow[];
  terminal: SessionRow[];
}

/** Live agent CLIs as the Sessions drawer lists them (board Sessions). History and sub-agents are left out. */
export function sessionGroups(runs: readonly Run[], report: ResourceReport | null, now: number, idleLimitMs: number | null = IDLE_LIMIT_MS): SessionGroups {
  const byRun = new Map<string, UsageGroup>();
  for (const g of report?.groups ?? []) if (g.kind === 'run' && g.runId) byRun.set(g.runId, g);
  const out: SessionGroups = { working: [], idle: [], warm: [], terminal: [] };
  for (const r of runs) {
    if (r.restored || r.parent || r.id.includes('~')) continue;
    if (r.status !== 'running' && r.status !== 'idle') continue;
    const g = byRun.get(r.id);
    const working = r.status === 'running';
    const since = working ? turnStart(r) : (r.endedAt ?? turnStart(r));
    out[working ? 'working' : 'idle'].push({
      key: r.id, kind: working ? 'working' : 'idle', runId: r.id, agent: r.agent,
      title: withoutAttachments(r.prompt).split('\n')[0] || r.agent,
      since, needsYou: r.permissions.length > 0,
      closesAt: working || idleLimitMs === null ? null : since + idleLimitMs,
      cpu: g?.cpu ?? null, memory: g?.memory ?? null, processes: g?.processes.length ?? 0,
    });
  }
  out.idle.sort((a, b) => (a.closesAt ?? 0) - (b.closesAt ?? 0));
  for (const [i, g] of (report?.groups ?? []).filter((x) => x.kind === 'warm').entries()) {
    out.warm.push({ key: `warm:${i}`, kind: 'warm', runId: null, agent: null, title: '', since: now, needsYou: false, closesAt: null, cpu: g.cpu, memory: g.memory, processes: g.processes.length });
  }
  for (const g of (report?.groups ?? []).filter((x) => x.kind === 'terminal')) {
    const key = g.runId ?? '';
    const thread = runs.find((r) => r.thread === key);
    const title = key.startsWith('project:') ? key.slice(8).split(/[\\/]/).filter(Boolean).at(-1) ?? key : thread ? withoutAttachments(thread.prompt).split('\n')[0] : key;
    out.terminal.push({ key: `terminal:${key}`, kind: 'terminal', runId: key, agent: null, title, since: now, needsYou: false, closesAt: null, cpu: g.cpu, memory: g.memory, processes: g.processes.length });
  }
  return out;
}

/** Root processes of a group: killing them ends their children too. */
export function rootPids(g: Pick<UsageGroup, 'processes'>): number[] {
  return g.processes.filter((x) => !g.processes.some((y) => y.pid === x.parent)).map((p) => p.pid);
}
