import { AgentId } from '../../core/protocol';
import { isSubagent, Run } from '../../services/runs/run';
import { TURN_STATUS_LABEL, turnStatus } from '../chat/conversation/turn-status';
import { MascotPose } from '../../shared/ui/mascot';
import { ConsoleLine, lineText } from '../chat/conversation/describe-line';
import { mascotPose } from '../chat/dock/dock-mascot';

export type SegKind = 'read' | 'edit' | 'exec' | 'wait';
/** One stretch of a lane on the shared time axis; `end` is null while it lasts. */
export interface Seg { kind: SegKind; at: number; end: number | null }
export interface Lane {
  runId: string;
  agent: AgentId;
  task: string;
  /** 1: started by the run above it (a delegated agent or an agent's own subagent). */
  depth: 0 | 1;
  /** An agent's own subagent (`<parent>~n`). */
  sub: boolean;
  state: MascotPose;
  /** The run's state in words. */
  label: string;
  /** The step it is on (or ended on). */
  now: string;
  startedAt: number;
  segs: Seg[];
  log: string[];
}

/** Segments kept per lane: older ones are dropped so a long run still draws fast. */
export const MAX_SEGS = 120;

const KIND: Record<string, SegKind> = {
  Read: 'read', Search: 'read', Grep: 'read', Fetch: 'read', Glob: 'read', LS: 'read', WebFetch: 'read', WebSearch: 'read',
  Update: 'edit', Write: 'edit', Delete: 'edit', Move: 'edit', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit',
  Bash: 'exec',
};

const isStep = (l: ConsoleLine) => l.tone === 'tool' || (l.tone === 'error' && !!l.key?.startsWith('tool:'));

/** The run that started this one: its `parent`, or for a subagent the id before `~`. */
function parentOf(r: Run): string | null {
  if (r.parent) return r.parent;
  return isSubagent(r) ? r.id.slice(0, r.id.lastIndexOf('~')) : null;
}

function segsOf(run: Run): Seg[] {
  // A step left open when the run ended stops where the run did.
  const close = run.status === 'running' ? null : run.endedAt;
  const raw: Seg[] = [];
  for (const l of run.lines) {
    if (l.at === undefined || !isStep(l)) continue;
    const kind = KIND[l.head?.name ?? ''];
    if (kind) raw.push({ kind, at: l.at, end: l.end ?? close });
  }
  for (const w of run.waits) raw.push({ kind: 'wait', at: w.from, end: w.to ?? close });
  raw.sort((a, b) => a.at - b.at);
  const merged: Seg[] = [];
  for (const s of raw) {
    const last = merged.at(-1);
    if (last && last.kind === s.kind) merged[merged.length - 1] = { ...last, end: last.end === null || s.end === null ? null : Math.max(last.end, s.end) };
    else merged.push(s);
  }
  return merged.slice(-MAX_SEGS);
}

function stepText(l: ConsoleLine): string {
  if (l.head) return l.head.arg ? `${l.head.name} ${l.head.arg}` : l.head.name;
  return lineText(l).replace(/^›\s*/, '');
}

function laneOf(run: Run, depth: 0 | 1, now: number, lastEvent: number | undefined): Lane {
  const step = run.lines.filter(isStep).at(-1);
  const label = TURN_STATUS_LABEL[turnStatus(run)];
  return {
    runId: run.id, agent: run.agent, task: run.prompt, depth, sub: isSubagent(run),
    state: mascotPose(run, { now, lastEvent }).pose, label, now: step ? stepText(step) : '', startedAt: run.startedAt,
    segs: segsOf(run),
    log: run.lines.filter((l) => l.tone !== 'muted' && l.tone !== 'ok' && l.text.trim()).map(lineText),
  };
}

/**
 * The lanes of a conversation on one time axis: every run of `thread`, each child right after
 * the run that started it (a subagent too, even when it reached the list first).
 */
/** `lastEvent`: `RunsService.lastEvent()`, so a lane's cat only thinks when its run has really gone quiet. */
export function laneRows(runs: Run[], thread: string, now: number, lastEvent: Record<string, number> = {}): { lanes: Lane[]; from: number; to: number } {
  const mine = runs.filter((r) => r.thread === thread).sort((a, b) => a.startedAt - b.startedAt);
  const ids = new Set(mine.map((r) => r.id));
  const lanes: Lane[] = [];
  const placed = new Set<string>();
  const place = (r: Run, depth: 0 | 1) => {
    if (placed.has(r.id)) return;
    placed.add(r.id);
    lanes.push(laneOf(r, depth, now, lastEvent[r.id]));
    for (const c of mine) if (parentOf(c) === r.id) place(c, 1);
  };
  for (const r of mine) {
    const p = parentOf(r);
    if (!p || !ids.has(p)) place(r, 0);
  }
  if (!mine.length) return { lanes, from: now, to: now };
  const from = Math.min(...mine.map((r) => r.startedAt));
  const ends = mine.map((r) => r.endedAt).filter((e): e is number => e !== null);
  const to = mine.some((r) => r.status === 'running') || !ends.length ? now : Math.max(...ends);
  return { lanes, from, to };
}
