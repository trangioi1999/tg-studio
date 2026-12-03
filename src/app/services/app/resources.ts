import { AgentId, ResourceReport, UsageGroup } from '../../core/protocol';
import { t } from '../../i18n/translate';
import { AGENT_META } from '../agents/agent-meta';
import { Run } from '../runs/run';

/** One line of the resource breakdown: a conversation, the warm session, a terminal, the app. */
export interface ResourceRow {
  key: string;
  group: UsageGroup;
  agent: AgentId | null;
  label: string;
  detail: string;
  /** The run is working or waiting; the rest are dimmed on the About board. */
  live: boolean;
  stop: boolean;
  stopTitle: string;
}

const ORDER = { app: 0, run: 1, warm: 2, terminal: 3, other: 4 } as const;

/** The name of the group's top process (`claude`, `codex-acp`, `zsh`). */
function rootName(g: UsageGroup): string {
  return (g.processes.find((p) => !g.processes.some((q) => q.pid === p.parent)) ?? g.processes[0])?.name ?? '';
}

/** Groups of the report as rows, runs labelled by their conversation; shared by the title-bar meter and Settings › About. */
export function resourceRows(r: ResourceReport | null, runs: readonly Run[]): ResourceRow[] {
  if (!r) return [];
  return [...r.groups].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.memory - a.memory).map((group, i) => {
    const procs = t('shell.resProcs', { n: group.processes.length });
    const cmd = rootName(group);
    const withCmd = (rest: string) => (cmd ? `${cmd} · ${rest}` : rest);
    if (group.kind === 'run') {
      const run = runs.find((x) => x.id === group.runId);
      const live = !!run && (run.status === 'running' || run.status === 'idle');
      return { key: `run:${group.runId}`, group, agent: run?.agent ?? null,
        label: run ? (run.prompt || AGENT_META[run.agent].name).slice(0, 60) : t('shell.resClosedChat'), detail: withCmd(procs),
        live, stop: live, stopTitle: t('shell.resStopChat') };
    }
    if (group.kind === 'warm') return { key: 'warm', group, agent: null, label: t('shell.resWarm'), detail: t('shell.resWarmDetail', { procs: withCmd(procs) }), live: true, stop: false, stopTitle: '' };
    if (group.kind === 'terminal') return { key: `terminal:${group.runId}`, group, agent: null, label: t('shell.resTerminal'), detail: withCmd(procs), live: false, stop: true, stopTitle: t('shell.resStopOther') };
    if (group.kind === 'other') return { key: `other:${i}`, group, agent: null, label: t('shell.resOther'), detail: group.processes.map((p) => p.name).join(', '), live: false, stop: true, stopTitle: t('shell.resStopOther') };
    return { key: 'app', group, agent: null, label: 'TG Studio', detail: r.webview ? t('shell.resCoreUi') : t('shell.resCore'), live: false, stop: false, stopTitle: '' };
  });
}
