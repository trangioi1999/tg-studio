import { Component, computed, inject } from '@angular/core';
import { RUN_STATUS_LABEL } from '../../services/runs/run';
import { RunsService } from '../../services/runs/runs.service';
import { UiService } from '../../services/app/ui.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { withoutAttachments } from '../../shared/utils/attachments';
import { LogSection, logSections, sectionTitle } from '../workbench/log-sections';

/**
 * The side panel's Agent tab. For now one row per run of the open conversation (agent, task,
 * status); a row opens that agent's big window. Wave 3 replaces it with lanes on a shared timeline.
 */
@Component({
  selector: 'tg-agent-lanes',
  imports: [AgentAvatar],
  template: `
    <ul class="sp-lanes" aria-label="Agent của cuộc trò chuyện">
      @for (s of sections(); track s.run.id) {
        <li>
          <button class="sp-lane" [class.nested]="s.role !== 'main'" [attr.data-run]="s.run.id" [title]="title(s) + ' · mở cửa sổ lớn'"
            (click)="ui.openAgentWindow(s.run.id, $any($event.currentTarget))">
            <tg-agent-avatar [agent]="s.run.agent" [size]="20" />
            <span class="sp-lane-text">
              <span class="sp-lane-who">{{ title(s) }}</span>
              <span class="sp-lane-task ellipsis">{{ task(s) }}</span>
            </span>
            <span class="pill" [attr.data-status]="s.run.status">{{ statusLabel[s.run.status] }}</span>
          </button>
        </li>
      } @empty {
        <li class="sp-empty dim">Chưa có agent nào. Giao việc ở ô chat, các agent của cuộc trò chuyện sẽ hiện ở đây.</li>
      }
    </ul>
  `,
})
export class AgentLanes {
  private readonly runs = inject(RunsService);
  protected readonly ui = inject(UiService);
  protected readonly statusLabel = RUN_STATUS_LABEL;
  readonly sections = computed(() => logSections(this.runs.runs(), this.runs.selected()?.thread));

  protected title(s: LogSection): string {
    return sectionTitle(s);
  }

  protected task(s: LogSection): string {
    if (s.role === 'subagent') return 'subagent';
    return withoutAttachments(s.run.prompt).split('\n')[0] || '—';
  }
}
