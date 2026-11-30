import { Component, inject } from '@angular/core';
import { computed, signal } from '@angular/core';
import { AgentId } from '../../../core/protocol';
import { Handoff } from '../../../services/runs/run';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { errorText } from '../../../shared/utils/errors';
import { ChatState } from '../chat.state';
import { t } from '../../../i18n/translate';

/** Work an agent proposed to hand over to another agent (tg-bridge handoff_to). */
@Component({
  selector: 'tg-handoff-cards',
  imports: [AgentAvatar],
  template: `
@for (h of taskHandoffs(); track h.id) {
  <section class="handoff" [attr.aria-label]="t('conversation.handoff')">
    <div class="handoff-head"><tg-agent-avatar [agent]="h.from" [size]="18" /> {{ t('conversation.handoffProposes', { from: meta[h.from].name }) }} <tg-agent-avatar [agent]="h.agent" [size]="18" /> <strong>{{ meta[h.agent].name }}</strong></div>
    <p>{{ h.task }}</p>
    @if (h.files.length) { <p class="mono dim">{{ h.files.join(', ') }}</p> }
    <div class="permission-actions">
      <button class="btn ghost sm" (click)="chat.runs.dismissHandoff(h.id)">{{ t('conversation.handoffDismiss') }}</button>
      <button class="btn ghost sm" [disabled]="handoffBusy() || !hasAgent(h.agent)" [title]="hasAgent(h.agent) ? t('conversation.handoffMoveTitle', { name: meta[h.agent].name }) : t('conversation.notInstalled')" (click)="acceptHandoff(h.id)">{{ t('conversation.handoffMove', { name: meta[h.agent].name }) }}</button>
      <button class="btn primary sm" [disabled]="handoffBusy() || !hasAgent(h.agent) || !!delegateBlocked(h)" [title]="delegateBlocked(h) ?? t('conversation.handoffDelegateTitle', { from: meta[h.from].name, to: meta[h.agent].name })" (click)="delegate(h)">{{ t('conversation.handoffDelegate', { from: meta[h.from].name, to: meta[h.agent].name }) }}</button>
    </div>
  </section>
}
  `,
})
export class HandoffCards {
  protected readonly chat = inject(ChatState);
  protected readonly meta = AGENT_META;
  protected readonly t = t;
  protected readonly taskHandoffs = computed(() => {
    const ids = new Set(this.chat.taskRuns().map((r) => r.id));
    return this.chat.runs.handoffs().filter((h) => ids.has(h.runId));
  });
  protected readonly handoffBusy = signal(false);

  protected hasAgent(id: AgentId): boolean {
    return this.chat.agents.agents().some((a) => a.id === id && a.path);
  }

  /** Why the proposer cannot take the task back to delegate it, if it cannot. */
  protected delegateBlocked(h: Handoff): string | null {
    if (!this.hasAgent(h.agent)) return t('conversation.notInstalled');
    const source = this.chat.runs.runs().find((r) => r.id === h.runId);
    if (!source?.task || source.status === 'done' || source.status === 'failed' || source.status === 'stopped' || source.status === 'interrupted') return t('conversation.handoffClosed', { name: this.meta[h.from].name });
    if (source.status === 'running') return t('conversation.handoffBusy', { name: this.meta[h.from].name });
    return null;
  }

  /** The proposer gets the task back with the instruction to delegate it: it stays in charge. */
  protected async delegate(h: Handoff): Promise<void> {
    this.handoffBusy.set(true);
    this.chat.error.set(null);
    try {
      await this.chat.runs.sendMessage(h.runId, delegateMessage(h));
      this.chat.runs.dismissHandoff(h.id);
    } catch (e) {
      this.chat.error.set(errorText(e));
    } finally {
      this.handoffBusy.set(false);
    }
  }

  protected async acceptHandoff(id: string): Promise<void> {
    const repo = this.chat.workspace.repo()?.root ?? this.chat.run()?.cwd ?? '';
    this.handoffBusy.set(true);
    this.chat.error.set(null);
    try {
      await this.chat.runs.acceptHandoff(id, repo);
    } catch (e) {
      this.chat.error.set(errorText(e));
    } finally {
      this.handoffBusy.set(false);
    }
  }
}

/** What the proposer is told when the user wants the task delegated, not the chat moved. */
export function delegateMessage(h: Handoff): string {
  const files = h.files.length ? `\nTệp liên quan: ${h.files.join(', ')}` : ''; // i18n: agent
  return `Đừng chuyển cuộc trò chuyện. Dùng tool delegate của tg-bridge giao việc này cho ${AGENT_META[h.agent].name} (agent: "${h.agent}"), đợi bằng wait_delegated rồi báo lại kết quả cho tôi:\n\n${h.task}${files}`; // i18n: agent
}
