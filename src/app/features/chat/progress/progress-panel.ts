import { Component, computed, inject } from '@angular/core';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { Run, isSubagent } from '../../../services/runs/run';
import { RunsService } from '../../../services/runs/runs.service';
import { UiService } from '../../../services/app/ui.service';
import { WorkspaceService } from '../../../services/workspace.service';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { diffStats } from '../../../shared/utils/diff-stats';
import { splitAttachments } from '../../../shared/utils/attachments';
import { taskOf } from '../conversation/agent-terminal';
import { planDone, planStep } from '../plan/plan-card';
import { I18nKey, t } from '../../../i18n/translate';

type Dot = 'wait' | 'run' | 'done' | 'fail' | 'idle';
export interface AgentRow { id: string; run: Run; name: string; role: string; dot: Dot }
export interface ContextChip { kind: 'file' | 'attachment' | 'mcp' | 'memory'; label: string; title: string }

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** How an agent of the chat is doing, in a word and a dot colour. */
export function agentState(r: Run): { dot: Dot; key: I18nKey } {
  if (r.permissions.length) return { dot: 'wait', key: 'chat.prog.waiting' };
  if (r.status === 'running') return { dot: 'run', key: 'chat.prog.working' };
  if (r.status === 'failed' || r.lastTurn === 'failed') return { dot: 'fail', key: 'chat.prog.failed' };
  if (r.status === 'stopped' || r.status === 'interrupted') return { dot: 'idle', key: 'chat.prog.stopped' };
  return { dot: 'done', key: 'chat.prog.done' };
}

/** The lead agent first, then the agents it delegated to and its own sub-agents, in start order. */
export function agentRows(all: Run[], lead: Run): AgentRow[] {
  const runs = all.filter((r) => r.thread === lead.thread && (r.id === lead.id || r.parent === lead.id)).sort((a, b) => a.startedAt - b.startedAt);
  return [lead, ...runs.filter((r) => r.id !== lead.id)].map((r) => {
    const s = agentState(r);
    const role = r.id === lead.id ? t('chat.prog.lead') : isSubagent(r) ? t('chat.prog.subagent') : taskOf(r.prompt);
    return { id: r.id, run: r, name: AGENT_META[r.agent].name.replace(/ (Code|CLI)$/, ''), role: `${role} · ${t(s.key)}`, dot: s.dot };
  });
}

/** What the chat works with: files the agents opened, files attached, MCP servers, memory files. */
export function contextChips(lead: Run, agents: Run[], touched: Record<string, string[]>): ContextChip[] {
  const out: ContextChip[] = [];
  const add = (c: ContextChip) => { if (!out.some((x) => x.kind === c.kind && x.title === c.title)) out.push(c); };
  for (const r of agents) for (const p of touched[r.id] ?? []) add({ kind: 'file', label: base(p), title: p });
  const prompts = [lead.prompt, ...lead.lines.filter((l) => l.tone === 'user').map((l) => l.text)];
  for (const text of prompts) for (const f of splitAttachments(text).files) add({ kind: 'attachment', label: base(f.path), title: f.path });
  for (const m of lead.context?.mcpTools ?? []) add({ kind: 'mcp', label: m.server, title: m.server });
  // The user's own memory file keeps its ~ so it does not read as the project's CLAUDE.md.
  for (const f of lead.context?.memoryFiles ?? []) add({ kind: 'memory', label: f.path.startsWith('~') ? f.path : base(f.path), title: f.path });
  return out.slice(0, 14);
}

/** The Progress tab beside the chat (board `Chat`): the plan, the chat's agents, its context, its changes. */
@Component({
  selector: 'tg-progress-panel',
  imports: [AgentAvatar],
  template: `
    @if (lead(); as r) {
      <div class="pg">
        <section class="pg-sec">
          @let d = done();
          <h3 class="pg-lbl">{{ r.plan.length ? t('chat.prog.planOf', { done: d.done, total: d.total }) : t('chat.plan.title') }}</h3>
          @for (e of r.plan; track $index) {
            @let s = step(e);
            <div class="pg-step" [attr.data-step]="s">
              <span class="pg-mark" aria-hidden="true"></span>
              <span class="pg-step-text">
                <span>{{ e.content }}</span>
                @if (s === 'now') { <span class="pg-detail">{{ r.permissions.length ? t('chat.prog.waitingApproval') : t('chat.prog.inProgress') }}</span> }
              </span>
            </div>
          } @empty {
            <p class="dim pg-none">{{ t('chat.plan.none') }}</p>
          }
        </section>
        <section class="pg-sec">
          <h3 class="pg-lbl">{{ t('chat.prog.agents') }}</h3>
          @for (a of agents(); track a.id) {
            <button class="pg-agent" (click)="open(a.id, $event)" [title]="t('conversation.expand')">
              <tg-agent-avatar [agent]="a.run.agent" [size]="18" />
              <span class="pg-agent-text" [title]="a.role"><b>{{ a.name }}</b><span>{{ a.role }}</span></span>
              <span class="pg-dot" [attr.data-dot]="a.dot" aria-hidden="true"></span>
            </button>
          }
        </section>
        @if (chips().length) {
          <section class="pg-sec">
            <h3 class="pg-lbl">{{ t('chat.prog.context') }}</h3>
            <div class="pg-chips">
              @for (c of chips(); track c.kind + c.title) {
                <span class="pg-chip" [title]="c.title">
                  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true">
                    @switch (c.kind) {
                      @case ('attachment') { <path d="M21 11l-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8"/> }
                      @case ('mcp') { <path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0zM12 17v5"/> }
                      @case ('memory') { <path d="M4 4h16v16H4zM8 9h8M8 13h8M8 17h5"/> }
                      @default { <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5"/> }
                    }
                  </svg>{{ c.label }}
                </span>
              }
            </div>
          </section>
        }
        @if (changes(); as c) {
          <button class="pg-changes" (click)="ui.panelTab.set('changes')">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M6 9h12M6 21h12"/></svg>
            <span class="pg-changes-text">
              <b>{{ t('common.files', { n: c.files }) }} {{ t('chat.prog.changed') }}</b>
              <span class="mono"><span class="add">+{{ c.added }}</span> <span class="del">−{{ c.removed }}</span> · {{ c.ready ? t('chat.prog.ready') : t('chat.prog.stillWorking') }}</span>
            </span>
            <span class="pg-review">{{ t('chat.prog.review') }} →</span>
          </button>
        }
      </div>
    } @else {
      <p class="dim pg-none pg">{{ t('chat.prog.empty') }}</p>
    }
  `,
})
export class ProgressPanel {
  protected readonly t = t;
  protected readonly ui = inject(UiService);
  private readonly runs = inject(RunsService);
  private readonly workspace = inject(WorkspaceService);
  protected readonly step = planStep;

  /** The conversation's lead run: the selected one, or the run that delegated it. */
  protected readonly lead = computed(() => {
    const r = this.runs.selected();
    if (!r?.parent) return r ?? null;
    return this.runs.runs().find((x) => x.id === r.parent) ?? r;
  });
  protected readonly done = computed(() => planDone(this.lead()?.plan ?? []));
  protected readonly agents = computed(() => {
    const lead = this.lead();
    return lead ? agentRows(this.runs.runs(), lead) : [];
  });
  protected readonly chips = computed(() => {
    const lead = this.lead();
    return lead ? contextChips(lead, this.agents().map((a) => a.run), this.runs.touched()) : [];
  });
  protected readonly changes = computed(() => {
    const lead = this.lead();
    const files = lead?.task ? (this.workspace.diffs()[lead.id] ?? []) : [];
    if (!lead || !files.length) return null;
    const { added, removed } = diffStats(files);
    return { files: files.length, added, removed, ready: lead.status !== 'running' };
  });

  protected open(runId: string, e: Event): void {
    this.ui.openAgentWindow(runId, e.currentTarget as HTMLElement);
  }
}
