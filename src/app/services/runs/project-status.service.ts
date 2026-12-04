import { Injectable, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AgentEvent, AgentId } from '../../core/protocol';
import { WorkspaceService } from '../workspace.service';
import { RunsService } from './runs.service';

/** How a project's script last went (board `ProjectSettings`: "✓ Last run 38s · Dec 2, 4:12 PM"). */
export interface ScriptRun {
  ok: boolean;
  at: number;
  secs: number | null;
  /** The last line of a failed check's output. */
  summary?: string;
  /** The agent a failed check was sent back to. */
  fixedBy?: AgentId | null;
}

interface Status {
  setup?: ScriptRun;
  check?: ScriptRun;
}

const KEY = 'tg.projectStatus';
const SETUP_DONE = 'task.noteSetupDone';
const SETUP_FAILED = ['task.setupFailed', 'task.setupKilled', 'task.setupError'];

function load(): Record<string, Status> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/**
 * The last run of each project's setup script and check, remembered across restarts so the
 * project page can say how they went. Setup is read from the core's notes; the check is
 * reported by CheckService.
 */
@Injectable({ providedIn: 'root' })
export class ProjectStatusService {
  private readonly backend = inject(AgentBackend);
  private readonly runs = inject(RunsService);
  private readonly workspace = inject(WorkspaceService);
  readonly status = signal<Record<string, Status>>(load());

  constructor() {
    void this.backend.onEvent((e) => this.on(e));
  }

  private on(e: AgentEvent): void {
    if (e.kind !== 'stderr') return;
    const data = e.data as { code?: unknown; params?: Record<string, unknown> } | null;
    const code = typeof data?.code === 'string' ? data.code : '';
    if (code !== SETUP_DONE && !SETUP_FAILED.includes(code)) return;
    const root = this.runs.runs().find((r) => r.id === e.runId)?.project || this.workspace.project()?.root;
    if (!root) return;
    const secs = Number(data?.params?.['seconds']);
    this.record(root, 'setup', { ok: code === SETUP_DONE, at: e.atMs || Date.now(), secs: Number.isFinite(secs) ? secs : null });
  }

  record(root: string, kind: keyof Status, run: ScriptRun): void {
    this.status.update((s) => ({ ...s, [root]: { ...s[root], [kind]: run } }));
    try {
      localStorage.setItem(KEY, JSON.stringify(this.status()));
    } catch {
      /* remembered for this session only */
    }
  }
}
