import { AgentId, PermissionRequest } from '../../core/protocol';
import { Run, turnStart } from '../../services/runs/run';
import { costOf } from '../../services/usage/pricing';
import { MascotPose } from '../../shared/ui/mascot';
import { plainText } from '../../shared/utils/plain-text';
import { withoutAttachments } from '../../shared/utils/attachments';
import { mascotPose, NAP_MS } from '../chat/dock/dock-mascot';
import { segmentsOf } from '../chat/conversation/timeline';
import { middleTruncate } from '../chat/conversation/tool-step';
import { planDone } from '../chat/plan/plan-card';
import { AGENT_META } from '../../services/agents/agent-meta';
import { t } from '../../i18n/translate';

export type BoardState = 'needs_you' | 'running' | 'done' | 'sleep' | 'failed';
export interface BoardCard {
  runId: string;
  agent: AgentId;
  title: string;
  project: string;
  parentTitle: string | null;
  state: BoardState;
  pose: MascotPose;
  tail: string[];
  durationMs: number;
  costUsd: number | null;
  contextPercent: number | null;
  permission: PermissionRequest | null;
  /** The run's plan, done share (0..100), while it runs with a plan. */
  progress: number | null;
  /** The line under the title (board `Agents`): sub-agent of …, the request waiting, the error, or project · last step. */
  detail: string;
}

/** Board `Agents`: four columns; a run asleep counts as done (or failed). */
export type BoardColumn = 'running' | 'needs_you' | 'done' | 'failed';
export const COLUMNS: BoardColumn[] = ['running', 'needs_you', 'done', 'failed'];
export function columnOf(c: Pick<BoardCard, 'state'>): BoardColumn {
  return c.state === 'sleep' ? 'done' : c.state;
}

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** Today's numbers above the columns: running, need you, done today, spent today, tokens today. */
export function boardKpis(runs: Run[], now: number): { running: number; needs: number; doneToday: number; spentToday: number | null; tokensToday: number } {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  let spent: number | null = null;
  let tokens = 0;
  for (const r of runs) {
    if (r.startedAt < today || !r.usage) continue;
    tokens += r.usage.inputTokens + r.usage.cachedInputTokens + r.usage.outputTokens;
    const usd = costOf(r.agent, r.usage, r.startedAt).usd;
    if (usd !== null) spent = (spent ?? 0) + usd;
  }
  return {
    running: runs.filter((r) => r.status === 'running' && !r.permissions.length).length,
    needs: runs.filter((r) => r.permissions.length).length,
    doneToday: runs.filter((r) => r.endedAt !== null && r.endedAt >= today && r.status !== 'running' && r.status !== 'failed' && r.lastTurn !== 'failed').length,
    spentToday: spent,
    tokensToday: tokens,
  };
}

const ORDER: BoardState[] = ['needs_you', 'running', 'failed', 'done', 'sleep'];
const DAY_MS = 24 * 60 * 60_000;
const titleOf = (r: Run): string => (withoutAttachments(r.prompt).trim() || t('board.untitled')).slice(0, 80);
const activityAt = (r: Run, lastEvent: Record<string, number>): number =>
  Math.max(lastEvent[r.id] ?? 0, r.endedAt ?? 0, turnStart(r));

function stateOf(r: Run, lastEvent: Record<string, number>, now: number): BoardState {
  if (r.permissions.length) return 'needs_you';
  if (r.status === 'running') return 'running';
  // Spec §11.5: a reloaded run sleeps, even one that failed before the restart.
  if (r.restored) return 'sleep';
  if (r.status === 'failed') return 'failed';
  if (now - activityAt(r, lastEvent) >= NAP_MS) return 'sleep';
  // Stopped/interrupted runs have no separate board state; recent endings are done.
  return 'done';
}

/** Runs are replaced on every change, so an unchanged run keeps its tail between clock ticks. */
const tails = new WeakMap<Run, string[]>();

/** Same CLI rows as the agent terminal, without prompts or protocol noise. */
function tailOf(r: Run): string[] {
  let tail = tails.get(r);
  if (!tail) tails.set(r, (tail = buildTail(r)));
  return tail;
}

function buildTail(r: Run): string[] {
  const rows: string[] = [];
  const append = (text: string): void => {
    rows.push(...text.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(s => middleTruncate(s, 80)));
  };
  for (const seg of segmentsOf(r.lines, r.status === 'running')) {
    if (seg.kind === 'text') append(plainText(seg.text));
    else if (seg.kind === 'work') {
      for (const step of seg.steps) {
        if (step.head) {
          const name = step.head.name.replace(/\s+/g, ' ');
          const arg = step.head.arg?.replace(/\s+/g, ' ');
          append(arg == null ? `● ${name}` : `● ${name}(${middleTruncate(arg, Math.max(1, 80 - name.length - 4))})`);
        } else append(`● ${step.text.replace(/\s+/g, ' ')}`);
        const result = step.diff ? `+${step.diff.added} −${step.diff.removed}` : step.result;
        if (result) append(`└ ${result.replace(/\s+/g, ' ')}`);
      }
    }
  }
  return rows.slice(-3);
}

/** One latest main run per eligible conversation, plus independently eligible children. */
export function boardCards(runs: Run[], lastEvent: Record<string, number>, now: number): BoardCard[] {
  const eligible = (r: Run): boolean => r.status === 'running' || r.permissions.length > 0 ||
    (r.endedAt !== null && r.endedAt >= now - DAY_MS);
  const byId = new Map(runs.map(r => [r.id, r]));
  const threads = new Map<string, Run[]>();
  for (const r of runs) {
    const key = r.thread || r.group || r.id;
    const list = threads.get(key) ?? [];
    list.push(r);
    threads.set(key, list);
  }
  const selected: { run: Run; title: string }[] = [];
  for (const list of threads.values()) {
    const main = list.filter(r => !r.parent).sort((a, b) => a.startedAt - b.startedAt);
    const latest = main.at(-1);
    if (latest && list.some(eligible)) selected.push({ run: latest, title: titleOf(main[0]) });
    for (const r of list) if (r.parent && eligible(r)) selected.push({ run: r, title: titleOf(r) });
  }
  const ranked = selected.map((s) => ({ ...s, state: stateOf(s.run, lastEvent, now), at: activityAt(s.run, lastEvent) }));
  ranked.sort((a, b) =>
    ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.at - a.at || b.run.startedAt - a.run.startedAt,
  );
  const selectedById = new Map(ranked.map(card => [card.run.id, card]));
  const children = new Map<string, typeof ranked>();
  for (const card of ranked) {
    const parent = card.run.parent ? selectedById.get(card.run.parent) : undefined;
    if (parent && parent.state === card.state) {
      const list = children.get(parent.run.id) ?? [];
      list.push(card);
      children.set(parent.run.id, list);
    }
  }
  const ordered: typeof ranked = [];
  const seen = new Set<string>();
  const append = (card: typeof ranked[number]): void => {
    if (seen.has(card.run.id)) return;
    seen.add(card.run.id);
    ordered.push(card);
    for (const child of children.get(card.run.id) ?? []) append(child);
  };
  for (const card of ranked) {
    const parent = card.run.parent ? selectedById.get(card.run.parent) : undefined;
    if (!parent || parent.state !== card.state) append(card);
  }
  // Keep malformed cyclic parent data visible without looping.
  for (const card of ranked) append(card);
  return ordered.map(({ run: r, title, state }): BoardCard => {
    const parent = r.parent ? byId.get(r.parent) : undefined;
    const tail = tailOf(r);
    const last = tail.at(-1)?.replace(/^[●└]\s*/, '') ?? '';
    const detail = state === 'needs_you' ? t('board.wantsTool')
      : state === 'failed' ? (last || t('board.failed'))
      : parent ? t('board.subOf', { agent: AGENT_META[parent.agent].name.replace(/ (Code|CLI)$/, '') })
      : [r.project ? base(r.project) : '', last].filter(Boolean).join(' · ');
    return {
      runId: r.id, agent: r.agent, title, project: r.project,
      parentTitle: parent ? titleOf(parent) : null,
      state,
      // No observed running → done transition in this pure projection: do not invent a cheer.
      pose: mascotPose(r, { now, lastEvent: lastEvent[r.id] }).pose,
      tail: tailOf(r),
      durationMs: Math.max(0, (r.status === 'running' ? now : r.endedAt ?? turnStart(r)) - turnStart(r)),
      costUsd: costOf(r.agent, r.usage, r.startedAt).usd,
      contextPercent: r.context?.percent ?? null,
      permission: r.permissions[0] ?? null,
      progress: state === 'running' && r.plan.length ? planDone(r.plan).pct : null,
      detail,
    };
  });
}

export function boardCounts(cards: BoardCard[]): Record<BoardState | 'all', number> {
  const counts = { all: cards.length, needs_you: 0, running: 0, failed: 0, done: 0, sleep: 0 };
  for (const card of cards) counts[card.state]++;
  return counts;
}
